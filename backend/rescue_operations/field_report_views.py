"""API báo cáo hiện trường: xem, gửi, bình chọn và kiểm tra an toàn quanh vị trí."""
import logging

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from .field_report_rules import (
    CLEARED_VISIBLE_MINUTES,
    GRACE_FIX_MINUTES,
    MAX_VOTE_CHANGES_PER_WAVE,
    MERGE_ACTIVE_HOURS,
    PENDING_TTL_HOURS,
    REOPEN_CLEARED_HOURS,
    VERIFIED_TTL_HOURS,
    VOTE_CHANGE_COOLDOWN_MINUTES,
    _are_addresses_compatible,
    _auto_expire_stale_reports,
    _build_voter_identifier,
    _extract_street_signature,
    _map_report_severity,
    _recalculate_report_state,
    _record_vote_with_dedup,
    _resolve_voter_role,
)
from .models import Zone, CrowdReport, CrowdReportVote
from .serializers import CrowdReportSerializer, CrowdReportVoteSerializer

logger = logging.getLogger(__name__)


@api_view(['GET'])
@permission_classes([AllowAny])
def preview_road_segment(request):
    """
    Xem trước (Preview) vị trí trên bản đồ:
    - Nếu scope=POINT: chỉ bắt điểm (lat, lng) vào đúng tim đường gần nhất, không trả Polyline đoạn đường.
    - Nếu scope=SEGMENT (mặc định khi tìm đoạn đường): trả về `road_geometry` (Polyline), `road_name`, `center_lat`, `center_lng`, `segment_length_m`.
    """
    from .pathfinding import extract_road_segment, snap_point_to_nearest_road

    scope = str(request.query_params.get('scope', '') or '').strip().upper()
    road_query = str(request.query_params.get('road_query') or request.query_params.get('address') or '').strip()
    raw_lat = request.query_params.get('lat')
    raw_lng = request.query_params.get('lng')
    raw_end_lat = request.query_params.get('end_lat')
    raw_end_lng = request.query_params.get('end_lng')

    def _parse_coord(raw_a, raw_b):
        if raw_a not in (None, '') and raw_b not in (None, ''):
            try:
                return float(raw_a), float(raw_b)
            except (TypeError, ValueError):
                return None, None
        return None, None

    lat, lng = _parse_coord(raw_lat, raw_lng)
    end_lat, end_lng = _parse_coord(raw_end_lat, raw_end_lng)

    if not road_query and (lat is None or lng is None):
        return Response({'error': 'Vui lòng nhập tên đoạn đường hoặc cung cấp tọa độ GPS.'}, status=400)

    if scope == 'POINT' and lat is not None and lng is not None:
        snapped = snap_point_to_nearest_road(lat, lng)
        return Response({
            'center_lat': snapped['lat'],
            'center_lng': snapped['lng'],
            'road_name': snapped.get('road_name', ''),
            'road_geometry': [],
            'segment_length_m': 0,
        })

    info = extract_road_segment(
        start_lat=lat,
        start_lng=lng,
        end_lat=end_lat,
        end_lng=end_lng,
        road_query=road_query if end_lat is None else None,
    )
    if not info.get('road_geometry'):
        return Response({'error': 'Không tìm thấy đoạn đường phù hợp. Hãy thử nhập rõ tên đường + quận/thành phố.'}, status=404)

    return Response(info)


@api_view(['GET'])
@permission_classes([AllowAny])
def field_report_list(request):
    """
    Danh sách báo cáo tình hình thực tế trên đường từ người dân.
    Tự động ẩn các điểm đã hết hạn (EXPIRED) hoặc bị Admin ẩn (is_hidden=True), trừ khi truyền include_hidden=true.
    """
    _auto_expire_stale_reports()

    include_hidden = request.query_params.get('include_hidden', '').lower() == 'true'
    queryset = CrowdReport.objects.prefetch_related('votes')

    if not include_hidden:
        queryset = queryset.filter(is_hidden=False).exclude(status__in=['REJECTED', 'EXPIRED'])

    status_filter = request.query_params.get('status')
    active_only = request.query_params.get('active_only', '').lower() == 'true'
    hazard = request.query_params.get('hazard_type')

    if status_filter:
        queryset = queryset.filter(status=status_filter.upper())
    elif active_only:
        queryset = queryset.filter(status__in=['PENDING', 'VERIFIED', 'RECEDING'], is_hidden=False)

    if hazard:
        queryset = queryset.filter(hazard_type=hazard.upper())

    try:
        limit = min(max(int(request.query_params.get('limit', 100)), 1), 500)
    except (TypeError, ValueError):
        limit = 100

    items = list(queryset[:limit])
    serializer = CrowdReportSerializer(items, many=True, context={'request': request})
    return Response({'count': len(items), 'results': serializer.data})


def _create_road_report_notification(vote, *, title, actor_label, address='', description=''):
    from communications.models import Notification

    report = vote.report
    location = address or report.address or f'{report.location_lat}, {report.location_lng}'
    details = [f'Vị trí: {location}', f'{actor_label}: {vote.voter_name}']
    if report.hazard_type == 'FLOOD' and vote.water_level_cm is not None:
        details.append(f'Mực nước ước tính: {vote.water_level_cm} cm')
    if description:
        details.append(description)

    Notification.objects.create(
        title=title,
        message='\n'.join(details),
        crowd_report=report,
        crowd_report_vote=vote,
    )


def _notify_admin_of_road_report(vote, submitted_address, submitted_description):
    if vote.user_id and vote.user.role != 'CITIZEN':
        return

    _create_road_report_notification(
        vote,
        title=f'Báo cáo đường sá: {vote.report.get_hazard_type_display()}',
        actor_label='Người báo',
        address=submitted_address,
        description=submitted_description,
    )


@api_view(['POST'])
@permission_classes([AllowAny])
def field_report_create(request):
    """
    Người dân (đã đăng nhập) gửi báo cáo hiện trường:
    - Chế độ POINT: Chỉ chấm 1 điểm icon tại vị trí hiện tại hoặc 1 điểm chạm trên bản đồ.
    - Chế độ SEGMENT: Chọn điểm đầu - cuối (hoặc tên đường) để tô màu đoạn đường kèm icon.
    """
    from datetime import timedelta
    from django.db import transaction
    from django.utils import timezone
    from .pathfinding import extract_road_segment, min_distance_to_road_segment, snap_point_to_nearest_road

    if not request.user or not request.user.is_authenticated:
        return Response({'error': 'Vui lòng đăng nhập tài khoản để gửi báo cáo tình hình.'}, status=401)

    _auto_expire_stale_reports()
    data = request.data

    address = str(data.get('address', '') or data.get('road_query', '') or '').strip()[:500]
    description = str(data.get('description', '') or '').strip()[:2000]

    raw_lat = data.get('location_lat')
    raw_lng = data.get('location_lng')
    lat, lng = None, None
    if raw_lat not in (None, '') and raw_lng not in (None, ''):
        try:
            lat = float(raw_lat)
            lng = float(raw_lng)
        except (TypeError, ValueError):
            lat, lng = None, None

    if lat is not None and lng is not None:
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            return Response({'error': 'Tọa độ GPS nằm ngoài phạm vi hợp lệ.'}, status=400)

    if (lat is None or lng is None) and not address:
        return Response({'error': 'Vui lòng nhập tên đoạn đường hoặc bật định vị GPS.'}, status=400)

    raw_end_lat = data.get('end_lat')
    raw_end_lng = data.get('end_lng')
    end_lat, end_lng = None, None
    if raw_end_lat not in (None, '') and raw_end_lng not in (None, ''):
        try:
            end_lat = float(raw_end_lat)
            end_lng = float(raw_end_lng)
        except (TypeError, ValueError):
            end_lat, end_lng = None, None

    hazard_type = str(data.get('hazard_type', 'FLOOD')).upper()
    valid_hazards = dict(CrowdReport.HAZARD_CHOICES)
    if hazard_type not in valid_hazards:
        hazard_type = 'FLOOD'

    try:
        water_level_cm = max(0, min(500, int(data.get('water_level_cm', 0) or 0)))
    except (TypeError, ValueError):
        water_level_cm = 0

    passability = str(data.get('passability', '') or '').strip().upper()[:25]
    raw_scope = str(data.get('report_scope', '') or '').strip().upper()
    if raw_scope in ('POINT', 'SEGMENT'):
        report_scope = raw_scope
    elif (end_lat is not None and end_lng is not None) or (lat is None or lng is None):
        report_scope = 'SEGMENT'
    else:
        report_scope = 'POINT'

    if report_scope == 'SEGMENT':
        # Trích xuất hình học đoạn đường thực tế (từ 2 điểm A-B hoặc tên đường)
        segment_info = extract_road_segment(
            start_lat=lat,
            start_lng=lng,
            end_lat=end_lat,
            end_lng=end_lng,
            road_query=address if end_lat is None else None,
        )
    else:
        # Chế độ 1 điểm: bắt tọa độ vào đúng tim đường gần nhất (tránh icon rơi vào nhà dân), không tô cả đoạn đường
        if lat is None or lng is None:
            geo_info = extract_road_segment(road_query=address)
            lat = geo_info.get('center_lat')
            lng = geo_info.get('center_lng')
            road_name_hint = geo_info.get('road_name', '')
        else:
            snapped = snap_point_to_nearest_road(lat, lng)
            lat = snapped['lat']
            lng = snapped['lng']
            road_name_hint = snapped.get('road_name', '')
        segment_info = {
            'center_lat': lat,
            'center_lng': lng,
            'end_lat': None,
            'end_lng': None,
            'road_geometry': [],
            'segment_length_m': 0,
            'road_name': road_name_hint,
        }

    center_lat = segment_info.get('center_lat') or lat
    center_lng = segment_info.get('center_lng') or lng
    if center_lat is None or center_lng is None:
        return Response({'error': 'Không xác định được vị trí sự cố này. Hãy thử chạm trực tiếp lên bản đồ hoặc nhập rõ tên đường hơn.'}, status=400)

    lat = float(center_lat)
    lng = float(center_lng)

    if not address and segment_info.get('road_name'):
        address = segment_info['road_name'][:500]
    elif address and segment_info.get('road_name') and ',' not in address and len(segment_info['road_name']) > len(address):
        address = segment_info['road_name'][:500]

    image_file = request.FILES.get('image')

    user = request.user if request.user and request.user.is_authenticated else None
    reporter_name = (
        getattr(user, 'full_name', '') or str(data.get('reporter_name', '') or '').strip() or 'Người dân'
    )[:150]
    voter_role = _resolve_voter_role(user, data)
    voter_identifier = _build_voter_identifier(user, data, reporter_name, request=request)

    severity = _map_report_severity(hazard_type, water_level_cm)
    now = timezone.now()
    active_cutoff = now - timedelta(hours=MERGE_ACTIVE_HOURS)
    reopen_cutoff = now - timedelta(hours=REOPEN_CLEARED_HOURS)

    # Quét ứng viên trong bán kính mở rộng (~550m) để đo khoảng cách thực tới toàn bộ Polyline đoạn đường
    deg_pad = 0.005
    candidates = CrowdReport.objects.filter(
        status__in=['PENDING', 'VERIFIED', 'RECEDING', 'CLEARED', 'EXPIRED'],
        hazard_type=hazard_type,
        location_lat__gte=lat - deg_pad,
        location_lat__lte=lat + deg_pad,
        location_lng__gte=lng - deg_pad,
        location_lng__lte=lng + deg_pad,
    )

    nearby_report = None
    min_dist = 160.0
    sig_new = _extract_street_signature(address)

    for cand in candidates:
        if cand.status in ('PENDING', 'VERIFIED', 'RECEDING'):
            if cand.is_hidden:
                continue
            if cand.updated_at < active_cutoff and cand.wave_started_at < active_cutoff:
                continue
        elif cand.status in ('CLEARED', 'EXPIRED'):
            ref_time = cand.cleared_at or cand.updated_at
            if ref_time < reopen_cutoff:
                continue

        if not _are_addresses_compatible(address, cand.address):
            continue

        # Đo khoảng cách tới toàn bộ dọc đoạn đường (road_geometry) thay vì chỉ đo tới 1 đầu mút
        dist = min_distance_to_road_segment(
            lat=lat, lng=lng,
            road_geometry=cand.road_geometry,
            fallback_lat=cand.location_lat,
            fallback_lng=cand.location_lng,
        )

        # Nếu 2 người gõ trùng tên đường (ví dụ cùng gõ "Đường Hàm Nghi") trong phạm vi 350m -> gộp luôn!
        sig_cand = _extract_street_signature(cand.address)
        effective_threshold = 350.0 if (sig_new and sig_cand and (sig_new in sig_cand or sig_cand in sig_new)) else min_dist

        if dist <= effective_threshold:
            min_dist = dist
            nearby_report = cand

    with transaction.atomic():
        if nearby_report:
            nearby_report = CrowdReport.objects.select_for_update().get(pk=nearby_report.pk)
            reopened = False

            # Quy tắc 3: Nếu báo cáo cũ đã CLEARED hoặc EXPIRED mà người dân báo ngập trở lại -> Mở đợt sự cố mới!
            if nearby_report.status in ('CLEARED', 'EXPIRED'):
                reopened = True
                nearby_report.incident_wave += 1
                nearby_report.wave_started_at = now
                nearby_report.cleared_at = None
                nearby_report.is_hidden = False
                nearby_report.votes.filter(is_active_vote=True).update(is_active_vote=False)
                is_trusted = voter_role in ('RESCUER', 'ADMIN')
                nearby_report.status = 'VERIFIED' if is_trusted else 'PENDING'
                nearby_report.is_verified = is_trusted
                nearby_report.water_level_cm = water_level_cm
                nearby_report.severity = severity
                nearby_report.report_count = 1

            if address and not nearby_report.address:
                nearby_report.address = address
            if passability:
                nearby_report.passability = passability
            if image_file:
                nearby_report.image = image_file
            if report_scope == 'SEGMENT' and (not nearby_report.road_geometry or (end_lat is not None and end_lng is not None)):
                nearby_report.report_scope = 'SEGMENT'
                nearby_report.end_lat = segment_info['end_lat']
                nearby_report.end_lng = segment_info['end_lng']
                nearby_report.road_geometry = segment_info['road_geometry']
                nearby_report.segment_length_m = segment_info['segment_length_m']
            if description and description not in (nearby_report.description or ''):
                nearby_report.description = '\n'.join(
                    filter(None, [nearby_report.description, f"[Đợt #{nearby_report.incident_wave} - {reporter_name}]: {description}"])
                )[:2000]

            report_vote = _record_vote_with_dedup(
                report=nearby_report,
                user=user,
                voter_identifier=voter_identifier,
                voter_name=reporter_name,
                voter_role=voter_role,
                verdict='CONFIRM_DANGER',
                note=description or (
                    f'Báo cáo ngập/sự cố trở lại (Mở đợt #{nearby_report.incident_wave}).'
                    if reopened else f'Báo cáo cùng đoạn đường (cách {round(min_dist)}m).'
                ),
                water_level_cm=water_level_cm if water_level_cm > 0 else None,
                image_file=image_file,
            )

            _recalculate_report_state(
                report=nearby_report,
                latest_verdict='CONFIRM_DANGER',
                latest_voter_role=voter_role,
                latest_water_level_cm=water_level_cm if water_level_cm > 0 else None,
            )
            nearby_report.save()
            _notify_admin_of_road_report(report_vote, address, description)

            result_data = CrowdReportSerializer(nearby_report, context={'request': request}).data
            result_data['corroborated'] = not reopened
            result_data['reopened'] = reopened
            result_data['distance_merged_m'] = round(min_dist)
            return Response(result_data, status=200)

        # Tạo điểm báo cáo hiện trường mới
        is_trusted = voter_role in ('RESCUER', 'ADMIN')
        initial_ttl_hours = VERIFIED_TTL_HOURS if is_trusted else PENDING_TTL_HOURS
        new_report = CrowdReport.objects.create(
            reporter=user,
            reporter_name=reporter_name,
            hazard_type=hazard_type,
            water_level_cm=water_level_cm,
            severity=severity,
            report_scope=report_scope,
            passability=passability,
            location_lat=lat,
            location_lng=lng,
            end_lat=segment_info['end_lat'],
            end_lng=segment_info['end_lng'],
            road_geometry=segment_info['road_geometry'],
            segment_length_m=segment_info['segment_length_m'],
            address=address,
            description=description,
            image=image_file if image_file else None,
            status='VERIFIED' if is_trusted else 'PENDING',
            is_verified=is_trusted,
            is_hidden=False,
            expires_at=now + timedelta(hours=initial_ttl_hours),
            report_count=1,
            incident_wave=1,
            wave_started_at=now,
        )

        report_vote = _record_vote_with_dedup(
            report=new_report,
            user=user,
            voter_identifier=voter_identifier,
            voter_name=reporter_name,
            voter_role=voter_role,
            verdict='CONFIRM_DANGER',
            note=description or 'Người đầu tiên gửi báo cáo tại đoạn đường này.',
            water_level_cm=water_level_cm if water_level_cm > 0 else None,
            image_file=image_file,
        )

        _notify_admin_of_road_report(report_vote, address, description)
        result_data = CrowdReportSerializer(new_report, context={'request': request}).data
        result_data['corroborated'] = False
        result_data['reopened'] = False
        return Response(result_data, status=201)


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([AllowAny])
def field_report_detail(request, pk):
    """
    - GET: Chi tiết một điểm báo cáo hiện trường kèm toàn bộ danh sách người đã vote & ảnh.
    - PATCH / DELETE: Admin ẩn/hiện (`is_hidden`), gia hạn hoặc đóng nhanh đoạn đường nếu thấy không đúng hoặc đã hết sự cố.
    """
    from datetime import timedelta
    from django.shortcuts import get_object_or_404
    from django.utils import timezone

    report = get_object_or_404(CrowdReport.objects.prefetch_related('votes'), pk=pk)

    if request.method == 'GET':
        return Response(CrowdReportSerializer(report, context={'request': request}).data)

    if request.method == 'DELETE':
        report.is_hidden = True
        report.status = 'REJECTED'
        report.save(update_fields=['is_hidden', 'status', 'updated_at'])
        return Response({'message': 'Đã ẩn đoạn đường khỏi bản đồ.', 'id': str(report.id), 'is_hidden': True})

    # PATCH: Cập nhật trạng thái ẩn/hiện hoặc đổi status từ Admin
    data = request.data
    now = timezone.now()
    if 'is_hidden' in data:
        report.is_hidden = bool(data.get('is_hidden'))
        if not report.is_hidden and report.status in ('EXPIRED', 'REJECTED'):
            report.status = 'VERIFIED' if report.is_verified else 'PENDING'
            report.expires_at = now + timedelta(hours=VERIFIED_TTL_HOURS)

    if 'status' in data and data['status'] in dict(CrowdReport.STATUS_CHOICES):
        report.status = data['status']
        if report.status == 'CLEARED':
            report.cleared_at = now
            report.water_level_cm = 0
            report.expires_at = now + timedelta(minutes=CLEARED_VISIBLE_MINUTES)
        elif report.status in ('REJECTED', 'EXPIRED'):
            report.is_hidden = True

    if 'extend_hours' in data:
        try:
            ext_h = max(1, min(48, int(data.get('extend_hours'))))
            report.expires_at = now + timedelta(hours=ext_h)
            report.is_hidden = False
        except (TypeError, ValueError):
            pass

    report.save()
    return Response(CrowdReportSerializer(report, context={'request': request}).data)


@api_view(['POST'])
@permission_classes([AllowAny])
def field_report_vote(request, pk):
    """
    Người dân / Đội cứu hộ / Admin (bắt buộc đăng nhập) gửi Vote xác nhận tình hình thực tế.
    Mỗi tài khoản giữ 1 phiếu hiện hành duy nhất mỗi chỗ, nhưng được phép đổi trạng thái khi tình hình thay đổi.
    Hỗ trợ thêm lệnh Admin/Cứu hộ: 'HIDE' (Ẩn ngay) và 'UNHIDE' (Hiện lại).
    """
    from datetime import timedelta
    from django.db import transaction
    from django.shortcuts import get_object_or_404
    from django.utils import timezone
    from .flow import admin

    if not request.user or not request.user.is_authenticated:
        return Response({'error': 'Vui lòng đăng nhập tài khoản để vote xác nhận tình hình.'}, status=401)

    raw_verdict = str(request.data.get('verdict', '') or '').upper()
    if raw_verdict == 'RESCUED':
        return Response({
            'error': 'Trạng thái "Đã được cứu" chỉ áp dụng cho tín hiệu cầu cứu SOS cá nhân, không dùng để đóng báo cáo ngập/chướng ngại vật trên đường (Quy tắc 4).'
        }, status=400)

    # Quyền Admin / Cứu hộ ẩn hoặc hiện lại đoạn đường ngay lập tức
    if raw_verdict in ('HIDE', 'UNHIDE'):
        if getattr(request.user, 'role', 'CITIZEN') not in ('ADMIN', 'RESCUER'):
            return Response({'error': 'Chỉ Quản trị viên hoặc Đội cứu hộ mới có quyền ẩn/hiện báo cáo.'}, status=403)
        with transaction.atomic():
            report = get_object_or_404(CrowdReport.objects.select_for_update(), pk=pk)
            now = timezone.now()
            if raw_verdict == 'HIDE':
                report.is_hidden = True
                if request.data.get('mark_rejected'):
                    report.status = 'REJECTED'
            else:
                report.is_hidden = False
                if report.status in ('EXPIRED', 'REJECTED'):
                    report.status = 'VERIFIED' if report.is_verified else 'PENDING'
                report.expires_at = now + timedelta(hours=VERIFIED_TTL_HOURS)
            report.save()
        return Response(CrowdReportSerializer(report, context={'request': request}).data, status=200)

    VERDICT_ALIAS = {
        'TRUE': 'CONFIRM_DANGER',
        'CONFIRM_DANGER': 'CONFIRM_DANGER',
        'STILL_DANGER': 'WORSENED',
        'WORSENED': 'WORSENED',
        'RECEDING': 'RECEDING',
        'WATER_RECEDING': 'RECEDING',
        'CLEARED': 'CLEARED',
        'ROAD_CLEARED': 'CLEARED',
        'FALSE': 'FALSE_REPORT',
        'FALSE_REPORT': 'FALSE_REPORT',
    }

    verdict = VERDICT_ALIAS.get(raw_verdict)
    if not verdict:
        return Response({'error': 'Lựa chọn xác nhận không hợp lệ.'}, status=400)

    note = str(request.data.get('note', '') or '').strip()[:1000]
    raw_wl = request.data.get('water_level_cm')
    water_level_cm = None
    if raw_wl is not None and raw_wl != '':
        try:
            water_level_cm = max(0, min(500, int(raw_wl)))
        except (TypeError, ValueError):
            water_level_cm = None

    image_file = request.FILES.get('image')

    user = request.user
    voter_name = (
        getattr(user, 'full_name', '') or getattr(user, 'username', '') or str(request.data.get('voter_name', '') or '').strip() or 'Người dân địa phương'
    )[:150]
    voter_role = _resolve_voter_role(user, request.data)
    voter_identifier = f"user:{user.id}"

    updated_vote = False
    with transaction.atomic():
        report = get_object_or_404(CrowdReport.objects.select_for_update(), pk=pk)
        reopened = False

        # Quy tắc 3: Luồng ngập trở lại — nếu điểm báo đã CLEARED hoặc EXPIRED mà có người báo CONFIRM_DANGER / WORSENED
        if report.status in ('CLEARED', 'EXPIRED') and verdict in ('CONFIRM_DANGER', 'WORSENED'):
            reopened = True
            report.incident_wave += 1
            report.wave_started_at = timezone.now()
            report.cleared_at = None
            report.is_hidden = False
            report.votes.filter(is_active_vote=True).update(is_active_vote=False)
            is_trusted = voter_role in ('RESCUER', 'ADMIN')
            report.status = 'VERIFIED' if is_trusted else 'PENDING'
            report.is_verified = is_trusted
            report.report_count = 1
            if water_level_cm is not None:
                report.water_level_cm = water_level_cm
                report.severity = _map_report_severity(report.hazard_type, report.water_level_cm)

        if not reopened:
            existing_vote = CrowdReportVote.objects.filter(
                report=report,
                voter_identifier=voter_identifier,
                incident_wave=report.incident_wave,
                is_active_vote=True,
            ).first()
            if existing_vote:
                same_wl = (water_level_cm is None or water_level_cm == existing_vote.water_level_cm)
                if existing_vote.verdict == verdict and not note and not image_file and same_wl:
                    return Response({
                        'error': 'Bạn đã vote trạng thái này cho vị trí hiện tại rồi. Hãy chọn trạng thái khác nếu tình hình thay đổi.'
                    }, status=409)

                if voter_role not in ('ADMIN', 'RESCUER'):
                    total_user_votes_in_wave = CrowdReportVote.objects.filter(
                        report=report,
                        voter_identifier=voter_identifier,
                        incident_wave=report.incident_wave,
                    ).count()
                    if total_user_votes_in_wave >= 1 + MAX_VOTE_CHANGES_PER_WAVE:
                        return Response({
                            'error': f'Bạn đã hết lượt đổi trạng thái cho điểm này (tối đa {MAX_VOTE_CHANGES_PER_WAVE} lần đổi).'
                        }, status=429)

                    elapsed_sec = (timezone.now() - existing_vote.voted_at).total_seconds()
                    if elapsed_sec > GRACE_FIX_MINUTES * 60:
                        # Sau 2 phút đầu: khóa đổi ngược giữa Vote Đúng và Vote Sai
                        if existing_vote.verdict == 'FALSE_REPORT' and verdict != 'FALSE_REPORT':
                            return Response({
                                'error': 'Bạn đã Vote Sai cho điểm này rồi, không thể đổi sang trạng thái xác nhận.'
                            }, status=400)
                        if existing_vote.verdict != 'FALSE_REPORT' and verdict == 'FALSE_REPORT':
                            return Response({
                                'error': 'Không thể chuyển sang Vote Sai sau 2 phút đã xác nhận. Bạn chỉ có thể cập nhật Nước đang rút / Đường đã thông.'
                            }, status=400)

                        cooldown_sec = VOTE_CHANGE_COOLDOWN_MINUTES * 60
                        if elapsed_sec < cooldown_sec:
                            wait_mins = max(1, int((cooldown_sec - elapsed_sec + 59) // 60))
                            return Response({
                                'error': f'Vui lòng đợi khoảng {wait_mins} phút nữa trước khi cập nhật lại trạng thái.'
                            }, status=429)

                updated_vote = True

        if image_file and not report.image:
            report.image = image_file

        # Quy tắc 1: Mỗi tài khoản giữ 1 phiếu hiện hành (is_active_vote=True), cho phép đổi trạng thái
        vote_obj = _record_vote_with_dedup(
            report=report,
            user=user,
            voter_identifier=voter_identifier,
            voter_name=voter_name,
            voter_role=voter_role,
            verdict=verdict,
            note=note,
            water_level_cm=water_level_cm,
            image_file=image_file,
        )

        # Tính toán lại trạng thái báo cáo theo Quy tắc 1, 2, 3, 4 và gia hạn expires_at
        was_verified = (report.status == 'VERIFIED')
        _recalculate_report_state(
            report=report,
            latest_verdict=verdict,
            latest_voter_role=voter_role,
            latest_water_level_cm=water_level_cm,
            allow_ttl_extend=not updated_vote,
        )
        report.save()
        if not admin(request.user):
            _create_road_report_notification(
                vote_obj,
                title=f'Bình chọn đường sá: {vote_obj.get_verdict_display()}',
                actor_label='Người bình chọn',
                description=f'Ghi chú: {vote_obj.note}' if vote_obj.note else '',
            )

    if (not updated_vote or reopened) and user.is_authenticated:
        VERDICT_LABELS = {
            'CONFIRM_DANGER': 'Còn nguy hiểm',
            'WORSENED': 'Nghiêm trọng hơn',
            'RECEDING': 'Nước đang rút',
            'CLEARED': 'Đường đã thông',
            'FALSE_REPORT': 'Báo cáo sai',
        }
        recipients = []
        if report.reporter_id and report.reporter_id != user.id:
            recipients.append(report.reporter)
        other_voters = CrowdReportVote.objects.filter(
            report=report,
            incident_wave=report.incident_wave,
            is_active_vote=True,
            user_id__isnull=False,
        ).exclude(user_id=user.id).select_related('user')
        recipients.extend(v.user for v in other_voters if v.user)
        if recipients:
            from communications.notify import notify_users
            place = report.address or 'địa điểm bạn quan tâm'
            verdict_text = VERDICT_LABELS.get(verdict, verdict)
            notify_users(
                recipients,
                'Có cập nhật mới tại điểm hiện trường',
                f'{voter_name} vừa xác nhận "{verdict_text}" tại {place}.',
                category='vote_update',
                severity='LOW',
            )

    if not was_verified and report.status == 'VERIFIED':
        try:
            from ai import background
            from ai.sos_verification import rescore_around
            background.submit(rescore_around, float(report.location_lat), float(report.location_lng), 1000)
        except Exception:
            logger.warning('[CrowdReport] Không xếp được lịch chấm lại SOS xung quanh.')

    data = CrowdReportSerializer(report, context={'request': request}).data
    data['latest_vote'] = CrowdReportVoteSerializer(vote_obj, context={'request': request}).data
    data['reopened'] = reopened
    data['updated_vote'] = updated_vote
    return Response(data, status=200 if updated_vote else 201)


@api_view(['GET'])
@permission_classes([AllowAny])
def safety_check(request):
    """
    Thẻ trạng thái GPS thông minh bán kính 1km trên Trang chủ Người dân (S2 + Quy tắc 6).
    GET /api/rescue_operations/safety-check/?lat=...&lng=...
    Quy tắc 6: Không có báo cáo thì ghi "Chưa ghi nhận nguy hiểm" (NO_DATA), không khẳng định "An toàn".
    """
    from .pathfinding import haversine_distance, min_distance_to_road_segment

    _auto_expire_stale_reports()

    try:
        lat = float(request.query_params.get('lat'))
        lng = float(request.query_params.get('lng'))
    except (TypeError, ValueError):
        return Response({'error': 'Thiếu tọa độ lat/lng hợp lệ.'}, status=400)

    deg_pad = 0.012  # ~1.3km bounding box
    nearby_hazards = []

    # 1. Quét các Zone đang ACTIVE / STABILIZING trong 1km
    active_zones = Zone.objects.filter(
        status__in=['ACTIVE', 'STABILIZING'],
        location_lat__gte=lat - deg_pad,
        location_lat__lte=lat + deg_pad,
        location_lng__gte=lng - deg_pad,
        location_lng__lte=lng + deg_pad,
    )
    for z in active_zones:
        dist = haversine_distance(lat, lng, float(z.location_lat), float(z.location_lng))
        if dist <= 1000:
            nearby_hazards.append({
                'type': 'ZONE',
                'id': str(z.id),
                'title': z.name,
                'status': z.status,
                'severity': z.severity,
                'distance_m': round(dist),
                'water_level_cm': None,
                'is_verified': True,
            })

    # 2. Quét các Báo cáo hiện trường (CrowdReport) đang mở và chưa bị ẩn trong 1km
    active_reports = CrowdReport.objects.filter(
        status__in=['PENDING', 'VERIFIED', 'RECEDING'],
        is_hidden=False,
        location_lat__gte=lat - deg_pad,
        location_lat__lte=lat + deg_pad,
        location_lng__gte=lng - deg_pad,
        location_lng__lte=lng + deg_pad,
    )
    for r in active_reports:
        dist = min_distance_to_road_segment(
            lat=lat, lng=lng,
            road_geometry=r.road_geometry,
            fallback_lat=r.location_lat,
            fallback_lng=r.location_lng,
        )
        if dist <= 1000:
            label = r.get_hazard_type_display()
            if r.status == 'RECEDING':
                label = f"{label} (Nước đang rút)"
            elif r.water_level_cm > 0:
                label = f"{label} ({r.water_level_cm}cm)"
            nearby_hazards.append({
                'type': 'FIELD_REPORT',
                'id': str(r.id),
                'title': label,
                'status': r.status,
                'severity': r.severity,
                'distance_m': round(dist),
                'water_level_cm': r.water_level_cm,
                'is_verified': r.is_verified,
                'report_count': r.report_count,
            })

    nearby_hazards.sort(key=lambda x: x['distance_m'])

    # Quy tắc 6: Không có báo cáo thì ghi "Chưa ghi nhận nguy hiểm", KHÔNG khẳng định "An toàn"
    if not nearby_hazards:
        return Response({
            'level': 'NO_DATA',
            'headline': 'Chưa ghi nhận nguy hiểm (Bán kính 1km)',
            'subtitle': 'Chưa có báo cáo sự cố trong bán kính 1km quanh bạn. Dữ liệu cộng đồng chưa đủ để khẳng định an toàn tuyệt đối — hãy luôn quan sát thực tế.',
            'nearby_count': 0,
            'closest_hazard': None,
            'hazards': [],
        })

    closest = nearby_hazards[0]
    dist_m = closest['distance_m']
    is_severe = any(
        h['severity'] in ('CRITICAL', 'HIGH') and h.get('status') != 'RECEDING' and h['distance_m'] <= 400
        for h in nearby_hazards
    )

    if dist_m <= 300 and closest.get('status') != 'RECEDING' or is_severe:
        level = 'DANGER'
        headline = f"CẢNH BÁO NGUY HIỂM (Cách {dist_m}m)"
        subtitle = f"Phát hiện {closest['title']} cách bạn {dist_m}m ({len(nearby_hazards)} điểm quanh 1km). Hạn chế di chuyển vào hướng này!"
    else:
        level = 'WARNING'
        headline = f"CẢNH GIÁC: Có sự cố cách {dist_m}m"
        subtitle = f"Ghi nhận {closest['title']} cách bạn {dist_m}m. Hãy bấm xem Bản đồ trước khi di chuyển."

    return Response({
        'level': level,
        'headline': headline,
        'subtitle': subtitle,
        'nearby_count': len(nearby_hazards),
        'closest_hazard': closest,
        'hazards': nearby_hazards[:10],
    })
