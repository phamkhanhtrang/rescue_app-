"""SOS intake and tracking. A signed, unlisted capability protects guest requests."""
import math
import re
import uuid
from decimal import Decimal
from django.contrib.auth import get_user_model
from django.core import signing
from django.db import transaction, IntegrityError
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.throttling import AnonRateThrottle
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from .models import SOSSignal, SOSEvent, Zone, SOSImage
from .serializers import SOSSignalSerializer, SOSImageSerializer

OPEN = ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS']
SUPPLY_SELECTION_TYPES = ('food', 'life_jacket', 'medicine', 'water')
SALT = 'guardian.sos.guest.v1'


def operator(user):
    return user.is_authenticated and user.is_active and user.role in ['ADMIN', 'RESCUER']


def admin(user):
    return (
        user.is_authenticated
        and user.is_active
        and (
            getattr(user, 'role', None) in ['ADMIN', 'OPERATOR']
            or getattr(user, 'is_staff', False)
            or getattr(user, 'is_superuser', False)
        )
    )


def ticket_key(token):
    if not isinstance(token, str) or not token or len(token) > 500:
        raise PermissionDenied('Mã theo dõi không hợp lệ.')
    try:
        return uuid.UUID(signing.loads(token, salt=SALT))
    except (signing.BadSignature, ValueError, TypeError):
        raise PermissionDenied('Mã theo dõi không hợp lệ.')


def owns(request, sos):
    if request.user.is_authenticated and str(sos.citizen_id) == str(request.user.pk):
        return True
    token = request.headers.get('X-SOS-Key')
    return bool(token and sos.citizen_id is None and sos.request_key == ticket_key(token))


def can_read(request, sos):
    if not (owns(request, sos) or operator(request.user)):
        raise PermissionDenied('Bạn không có quyền xem yêu cầu này.')


def event(sos, kind, message, user=None):
    SOSEvent.objects.create(sos=sos, kind=kind, message=message,
        actor=user if user and user.is_authenticated else None)


@transaction.atomic
def recount(zone_id):
    if not zone_id:
        return
    zone_query = Zone.objects.filter(pk=zone_id)
    zone = zone_query.select_for_update(no_key=True).only('name', 'status').first()
    if zone is None:
        return

    all_sos = SOSSignal.objects.filter(zone_id=zone_id).exclude(verification_status='INCORRECT')
    active_sos = list(all_sos.filter(status__in=OPEN))
    total_people = sum(sos.people_count or 0 for sos in active_sos)
    updates = {
        'people_affected': total_people,
        'rescuers_needed': max(1, (total_people + 4) // 5) if total_people else 0,
    }
    rescued_count = 0
    if active_sos:
        from ai.clustering import map_severity
        updates['severity'] = map_severity(active_sos)
    elif zone.status in ('ACTIVE', 'STABILIZING'):
        outcomes = all_sos.aggregate(
            total=Count('pk'),
            rescued=Count('pk', filter=Q(signal_type='SOS', status='RESOLVED')),
        )
        if outcomes['total']:
            updates['status'] = 'RESOLVED'
            rescued_count = outcomes['rescued']

    zone_query.update(**updates)

    # Only count an actual rescue as success when the zone closes.
    if rescued_count:
        from communications.models import Notification

        Notification.objects.create(
            zone=zone,
            title=f'Khu vực đã giải quyết: {zone.name}',
            message=f'Đã xử lý thành công {rescued_count} SOS trong khu vực.',
        )

    # If zone has auto-resolved, close ongoing missions and free rescue teams
    if updates.get('status') == 'RESOLVED':
        from django.utils import timezone
        from reporting.models import Mission, MissionEvent
        active_missions = Mission.objects.filter(
            zone_id=zone_id,
            status__in=['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP']
        )
        for mission in active_missions:
            mission.status = 'COMPLETED'
            mission.completed_at = timezone.now()
            mission.outcome_note = 'Tất cả SOS trong vùng đã được giải quyết. Nhiệm vụ tự động hoàn thành.'
            mission.save(update_fields=['status', 'completed_at', 'outcome_note'])
            MissionEvent.objects.create(
                mission=mission,
                message='Hệ thống: Vùng đã giải quyết xong toàn bộ SOS, tự động hoàn thành nhiệm vụ.'
            )


MERGE_ZONE_MAX_EDGE_DISTANCE_M = 300


def _zone_effective_radius_m(zone):
    """Bán kính hiệu dụng của Zone (lấy max giữa radius_meters, CLUSTER_RADIUS_M=300m, và SOS xa nhất)."""
    from ai.clustering import CLUSTER_RADIUS_M, haversine_m

    radius = max(float(CLUSTER_RADIUS_M), float(getattr(zone, 'radius_meters', 0) or 0))
    z_lat, z_lng = float(zone.location_lat), float(zone.location_lng)
    for lat, lng in zone.sos_signals.filter(
            location_lat__isnull=False, location_lng__isnull=False).values_list('location_lat', 'location_lng'):
        dist = haversine_m(z_lat, z_lng, float(lat), float(lng))
        if dist > radius:
            radius = dist
    return radius


def _enclosing_circle(lat1, lng1, r1, lat2, lng2, r2):
    """Tính tâm và bán kính vòng tròn nhỏ nhất bao trọn cả (lat1, lng1, r1) và (lat2, lng2, r2)."""
    from ai.clustering import haversine_m

    d = haversine_m(lat1, lng1, lat2, lng2)
    if d <= 1e-6:
        return lat1, lng1, max(r1, r2)
    if d + r2 <= r1:
        return lat1, lng1, r1
    if d + r1 <= r2:
        return lat2, lng2, r2

    new_r = (d + r1 + r2) / 2.0
    ratio = (new_r - r1) / d
    new_lat = lat1 + ratio * (lat2 - lat1)
    new_lng = lng1 + ratio * (lng2 - lng1)
    return new_lat, new_lng, new_r


@api_view(['POST'])
@permission_classes([AllowAny])
def manage_zone(request):
    """Admin moves SOS between zones, detaches them, or merges zones."""
    if not admin(request.user):
        raise PermissionDenied('Chỉ admin được điều chỉnh vùng cứu hộ.')
    action = request.data.get('action')
    sos_ids = [str(value) for value in (request.data.get('sos_ids') or [])]
    target_zone_id = request.data.get('target_zone')
    source_zone_ids = [str(value) for value in (request.data.get('source_zone_ids') or [])]
    if action not in ['move_sos', 'detach_sos', 'merge_zones']:
        raise ValidationError('Thao tác vùng không hợp lệ.')

    with transaction.atomic():
        if action == 'merge_zones':
            if not target_zone_id or not source_zone_ids:
                raise ValidationError('Cần vùng đích và ít nhất một vùng nguồn.')
            if str(target_zone_id) in source_zone_ids:
                raise ValidationError('Vùng đích không thể đồng thời là vùng nguồn.')
            locked = {str(z.pk): z for z in Zone.objects.select_for_update().filter(
                pk__in=sorted(set(source_zone_ids + [str(target_zone_id)]))
            )}
            target = locked.get(str(target_zone_id))
            sources = [locked.get(value) for value in source_zone_ids]
            if not target or any(zone is None for zone in sources):
                raise ValidationError('Không tìm thấy vùng cần gộp.')
            if target.status == 'RESOLVED':
                raise ValidationError('Không thể gộp vào vùng đã đóng.')
            t_lat = float(target.location_lat)
            t_lng = float(target.location_lng)
            t_radius = _zone_effective_radius_m(target)
            from ai.clustering import haversine_m
            for source in sources:
                if source.missions.filter(status__in=['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP']).exists():
                    raise ValidationError(f'Vùng {source.name} còn đội đang hoạt động nên chưa thể gộp.')
                s_lat = float(source.location_lat)
                s_lng = float(source.location_lng)
                s_radius = _zone_effective_radius_m(source)
                center_dist = haversine_m(s_lat, s_lng, t_lat, t_lng)
                edge_dist = max(0.0, center_dist - (s_radius + t_radius))
                if edge_dist > MERGE_ZONE_MAX_EDGE_DISTANCE_M:
                    raise ValidationError(
                        f'Vùng {source.name} cách {target.name} {int(round(edge_dist))}m '
                        f'(tính từ viền ngoài), vượt quá giới hạn {MERGE_ZONE_MAX_EDGE_DISTANCE_M}m.'
                    )
                t_lat, t_lng, t_radius = _enclosing_circle(t_lat, t_lng, t_radius, s_lat, s_lng, s_radius)

            SOSSignal.objects.filter(zone__in=sources).update(zone=target)
            for source in sources:
                recount(source.pk)
                if not source.missions.exists():
                    source.delete()
                else:
                    source.status = 'RESOLVED'
                    source.save(update_fields=['status', 'updated_at'])

            target.location_lat = Decimal(str(round(t_lat, 7)))
            target.location_lng = Decimal(str(round(t_lng, 7)))
            target.radius_meters = int(math.ceil(t_radius))
            target.save(update_fields=['location_lat', 'location_lng', 'radius_meters', 'updated_at'])
            recount(target.pk)
            event_message = f'Đã gộp {len(sources)} vùng vào {target.name}.'
            return Response({
                'message': event_message,
                'target_zone': str(target.pk),
                'radius_meters': target.radius_meters,
            })

        if not sos_ids:
            raise ValidationError('Hãy chọn ít nhất một SOS.')
        signals = list(SOSSignal.objects.select_for_update().filter(pk__in=sos_ids))
        if len(signals) != len(set(sos_ids)):
            raise ValidationError('Một số SOS không tồn tại.')
        if any(signal.assigned_mission and signal.assigned_mission.status in ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'] for signal in signals):
            raise ValidationError('Không thể chuyển SOS đang có đội phụ trách. Hãy bàn giao nhiệm vụ trước.')
        old_zone_ids = {signal.zone_id for signal in signals if signal.zone_id}
        target = None
        if action == 'move_sos':
            if not target_zone_id:
                raise ValidationError('Hãy chọn vùng đích.')
            target = get_object_or_404(Zone.objects.select_for_update(), pk=target_zone_id)
            if target.status == 'RESOLVED':
                raise ValidationError('Không thể chuyển SOS vào vùng đã đóng.')
        for signal in signals:
            signal.zone = target
            signal.save(update_fields=['zone', 'updated_at'])
            event(signal, 'ZONE_CHANGED',
                f'Admin chuyển yêu cầu vào vùng {target.name}.' if target else 'Admin tách yêu cầu thành SOS đơn lẻ.',
                request.user)
        for zone_id in old_zone_ids:
            recount(zone_id)
        if target:
            recount(target.pk)
        return Response({'message': f'Đã cập nhật vùng cho {len(signals)} SOS.'})


def serialize(sos, viewer=None, show_fake_warning=None):
    can_see_warning = bool(show_fake_warning) if show_fake_warning is not None else bool(viewer and operator(viewer))
    result = dict(SOSSignalSerializer(sos, context={'show_fake_warning': can_see_warning}).data)
    result.update({k: getattr(sos, k) for k in [
        'contact_name', 'contact_phone', 'address', 'location_source',
        'verification_status', 'trust_score', 'trust_tier', 'verification_method',
        'updated_at', 'supplies_needed', 'supplies_delivered', 'ai_analysis']})
    result['events'] = list(sos.events.values('id', 'kind', 'message', 'created_at'))
    m = sos.assigned_mission
    result['mission_status'] = m.status if m else None
    result['assigned_rescuer'] = ({'id': m.rescuer_id, 'name': m.rescuer.full_name,
        'phone': m.rescuer.phone} if m and m.rescuer else None)
    # Người gửi chỉ thấy vị trí đội khi đội đang trên đường hoặc đang xử lý.
    if result['assigned_rescuer'] and m.status in ['ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP']:
        profile = getattr(m.rescuer, 'rescuer_profile', None)
        if profile and profile.current_lat is not None and profile.current_lng is not None:
            result['assigned_rescuer'].update(lat=float(profile.current_lat),
                lng=float(profile.current_lng), location_updated_at=profile.location_updated_at)
    return result


def _handle_fake_sos_escalation(sos, actor, reason):
    """
    Xử lý theo số lần SOS của Citizen bị xác nhận là tin giả (INCORRECT):
      1 lần: Gửi thông báo nhắc nhở Citizen
      2 lần: Gửi cảnh báo vi phạm nghiêm trọng
      3 lần: Cảnh báo mức cuối & đánh dấu để SOS tiếp theo cảnh báo Admin + Đội cứu hộ
      4 lần: Tạm khóa tài khoản + gửi email thông báo & hướng dẫn khiếu nại
    """
    if not sos.citizen_id:
        return None
    from django.conf import settings
    from django.core.mail import send_mail
    from accounts.models import AccountEvent, User
    from communications.models import Alert

    citizen = User.objects.select_for_update().filter(pk=sos.citizen_id).first()
    if not citizen or citizen.role != 'CITIZEN':
        return None

    fake_count = SOSSignal.objects.filter(citizen_id=citizen.pk, verification_status='INCORRECT').count()
    info = {'fake_count': fake_count, 'level': fake_count, 'account_banned': False, 'email_sent': False, 'message': ''}

    if fake_count == 1:
        Alert.objects.create(
            recipient_user=citizen,
            audience='CITIZEN',
            source='SYSTEM',
            category='system',
            severity='WARNING',
            message_type='BROADCAST',
            title='Nhắc nhở: Tín hiệu SOS chưa chính xác (Lần 1)',
            description=(
                f'Yêu cầu SOS ngày {sos.sent_at.strftime("%d/%m %H:%M")} của bạn đã bị xác nhận thông tin không chính xác'
                f'{f" ({reason})" if reason else ""}. Vui lòng chỉ gửi SOS khi thực sự cần cứu trợ khẩn cấp.'
            ),
        )
        info['message'] = 'Đã gửi thông báo nhắc nhở lần 1 tới công dân.'
    elif fake_count == 2:
        Alert.objects.create(
            recipient_user=citizen,
            audience='CITIZEN',
            source='SYSTEM',
            category='emergency',
            severity='HIGH',
            message_type='EMERGENCY',
            title='Cảnh báo vi phạm nghiêm trọng: Gửi SOS sai sự thật (Lần 2)',
            description=(
                f'Bạn đã 2 lần gửi tín hiệu SOS sai sự thật{f" (Lần này: {reason})" if reason else ""}. '
                'Hành vi này gây ảnh hưởng nghiêm trọng đến công tác điều phối cứu hộ. Nếu tiếp tục vi phạm, tài khoản sẽ bị đánh dấu cảnh báo và khóa.'
            ),
        )
        info['message'] = 'Đã gửi cảnh báo vi phạm nghiêm trọng lần 2 tới công dân.'
    elif fake_count == 3:
        Alert.objects.create(
            recipient_user=citizen,
            audience='CITIZEN',
            source='SYSTEM',
            category='emergency',
            severity='CRITICAL',
            message_type='EMERGENCY',
            title='Cảnh báo mức cuối: Tài khoản có dấu hiệu gửi SOS giả (Lần 3)',
            description=(
                'Hệ thống đã ghi nhận 3 lần bạn gửi tín hiệu SOS không chính xác. '
                'Tài khoản của bạn đã bị đánh dấu theo dõi; nếu tái phạm thêm 1 lần nữa (lần thứ 4), tài khoản sẽ bị tạm khóa tự động.'
            ),
        )
        info['message'] = 'Đã đánh dấu Citizen có lịch sử gửi SOS giả (3 lần) và gửi cảnh báo mức cuối. Các SOS tiếp theo sẽ hiện cảnh báo cho Admin & Đội cứu hộ.'
    elif fake_count >= 4:
        ban_reason = f'Tự động tạm khóa do có {fake_count} lần gửi tín hiệu SOS giả.{f" Lý do gần nhất: {reason}" if reason else ""}'
        if citizen.is_active:
            citizen.is_active = False
            citizen.account_reason = ban_reason
            citizen.session_version += 1
            citizen.save(update_fields=['is_active', 'account_reason', 'session_version'])
            from accounts.passwords import disable_push
            disable_push(citizen)
            AccountEvent.objects.create(user=citizen, actor=actor, action='ban', reason=ban_reason)
            info['account_banned'] = True

        Alert.objects.create(
            recipient_user=citizen,
            audience='CITIZEN',
            source='SYSTEM',
            category='emergency',
            severity='CRITICAL',
            message_type='EMERGENCY',
            title='Tài khoản đã bị tạm khóa do gửi SOS giả 4 lần',
            description=ban_reason,
        )

        if citizen.email:
            appeal_body = (
                f'Kính gửi {citizen.full_name or "Quý công dân"},\n\n'
                f'Tài khoản SENTINEL gắn với số điện thoại {citizen.phone} đã bị TẠM KHÓA do hệ thống ghi nhận '
                f'{fake_count} lần tín hiệu SOS bị quản trị viên xác nhận là thông tin giả / sai sự thật.\n'
                f'Lý do gần nhất: {reason or "Thông tin không chính xác"}.\n\n'
                'HƯỚNG DẪN KHIẾU NẠI / XÁC MINH MỞ KHÓA:\n'
                '1. Phản hồi trực tiếp email này hoặc liên hệ Ban Chỉ Huy cứu hộ địa phương.\n'
                f'2. Cung cấp đầy đủ: Họ tên, Số điện thoại ({citizen.phone}), mã SOS gần nhất ({sos.pk}) và lý do giải trình.\n'
                '3. Quản trị viên sẽ kiểm tra lại nhật ký xử lý và mở khóa tài khoản nếu có sai sót.\n\n'
                'Trân trọng,\nBan Điều Phối Cứu Hộ SENTINEL'
            )
            try:
                info['email_sent'] = bool(send_mail(
                    'Thông báo tạm khóa tài khoản SENTINEL & Hướng dẫn khiếu nại',
                    appeal_body,
                    settings.DEFAULT_FROM_EMAIL,
                    [citizen.email],
                    fail_silently=False,
                ))
            except Exception:
                import logging
                logging.getLogger(__name__).warning('Không gửi được email khóa tài khoản tới %s', citizen.email)
        info['message'] = (
            f'Đã tạm khóa tài khoản {citizen.full_name} (4 lần gửi SOS giả)'
            + (' và đã gửi email hướng dẫn khiếu nại.' if info['email_sent'] else '.')
        )
    return info


class IntakeThrottle(AnonRateThrottle):
    rate = '20/hour'


VN_PHONE_RE = re.compile(r'^(0|\+?84)(3|5|7|8|9)\d{8}$')


class Intake(serializers.Serializer):
    contact_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default='')
    phone = serializers.CharField(
        max_length=30,
        required=True,
        allow_blank=False,
        error_messages={'required': 'Vui lòng nhập số điện thoại liên hệ.', 'blank': 'Vui lòng nhập số điện thoại liên hệ.'},
    )
    address = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')
    location_lat = serializers.DecimalField(max_digits=10, decimal_places=7, min_value=-90, max_value=90)
    location_lng = serializers.DecimalField(max_digits=10, decimal_places=7, min_value=-180, max_value=180)
    location_source = serializers.ChoiceField(choices=['GPS', 'MAP', 'ADDRESS'], default='GPS')
    emergency_type = serializers.ChoiceField(choices=['RESCUE', 'MEDICAL', 'FOOD', 'SUPPLY', 'OTHER'])
    people_count = serializers.IntegerField(min_value=1, max_value=10000)
    note = serializers.CharField(
        max_length=4000,
        required=True,
        allow_blank=False,
        error_messages={
            'required': 'Vui lòng nhập ghi chú mô tả tình huống.',
            'blank': 'Vui lòng nhập ghi chú mô tả tình huống.',
        },
    )

    def validate_note(self, value):
        cleaned = str(value or '').strip()
        if len(cleaned) < 10:
            raise serializers.ValidationError('Ghi chú mô tả tình huống phải có tối thiểu 10 ký tự.')
        return cleaned

    def validate_phone(self, value):
        cleaned = re.sub(r'[\s.\-()]', '', str(value or ''))
        if not VN_PHONE_RE.match(cleaned):
            raise serializers.ValidationError('Số điện thoại không đúng định dạng Việt Nam (ví dụ: 0912345678).')
        if cleaned.startswith('+84'):
            return '0' + cleaned[3:]
        if cleaned.startswith('84') and len(cleaned) == 11:
            return '0' + cleaned[2:]
        return cleaned


def _unfinished_sos_id(**filters):
    return (
        SOSSignal.objects.filter(signal_type='SOS', **filters)
        .exclude(status__in=('RESOLVED', 'CANCELLED'))
        .order_by('-sent_at')
        .values_list('pk', flat=True)
        .first()
    )


def _active_sos_conflict(sos_id):
    return Response({
        'code': 'active_sos_exists',
        'error': 'Bạn chỉ có thể gửi SOS mới khi yêu cầu đang xử lý đã hoàn thành hoặc được hủy.',
        'sos_id': str(sos_id),
    }, status=409)


def _guest_sos_keys(data):
    tokens = data.getlist('previous_sos_keys') if hasattr(data, 'getlist') else data.get('previous_sos_keys', [])
    if not isinstance(tokens, list):
        return []
    keys = set()
    for token in tokens:
        try:
            keys.add(ticket_key(token))
        except PermissionDenied:
            continue
    return keys


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([IntakeThrottle])
def draft(request):
    token = request.headers.get('X-SOS-Key')
    if token:
        sos = SOSSignal.objects.filter(request_key=ticket_key(token)).first()
        if sos:
            can_read(request, sos)
        return Response({'sos': serialize(sos) if sos else None})
    if request.user.is_authenticated and request.user.role == 'CITIZEN':
        active_id = _unfinished_sos_id(citizen=request.user)
        if active_id is not None:
            return _active_sos_conflict(active_id)
    return Response({'tracking_key': signing.dumps(str(uuid.uuid4()), salt=SALT)})


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([IntakeThrottle])
def create(request):
    key = ticket_key(request.headers.get('X-SOS-Key'))
    existing = SOSSignal.objects.filter(request_key=key).first()
    if existing:
        can_read(request, existing)
        return Response(serialize(existing))
    data = Intake(data=request.data)
    data.is_valid(raise_exception=True)
    values = data.validated_data
    values['contact_phone'] = values.pop('phone')
    citizen = request.user if request.user.is_authenticated else None
    guest_keys = _guest_sos_keys(request.data) if citizen is None else set()

    uploaded_images = request.FILES.getlist('images')
    if not uploaded_images and request.FILES.get('image'):
        uploaded_images = [request.FILES.get('image')]

    try:
        with transaction.atomic():
            if citizen and citizen.role == 'CITIZEN':
                # Serialize new submissions for this account, including requests with different keys.
                get_user_model().objects.select_for_update().only('pk').get(pk=citizen.pk)
                existing = SOSSignal.objects.filter(request_key=key).first()
                if existing:
                    can_read(request, existing)
                    return Response(serialize(existing, viewer=citizen))
                active_id = _unfinished_sos_id(citizen=citizen)
            else:
                active_id = _unfinished_sos_id(citizen__isnull=True, request_key__in=guest_keys) if guest_keys else None
            if active_id is not None:
                return _active_sos_conflict(active_id)

            sos = SOSSignal.objects.create(request_key=key, citizen=citizen, **values)
            event(sos, 'CREATED', 'Đã tiếp nhận yêu cầu cứu trợ.', citizen)

            # Đính kèm ảnh hiện trường trực tiếp trong cùng 1 request
            for img in uploaded_images[:10]:
                SOSImage.objects.create(sos=sos, image=img)
            if uploaded_images:
                event(sos, 'IMAGE', f'Đã tải lên {len(uploaded_images)} ảnh hiện trường.', citizen)
    except IntegrityError:
        sos = SOSSignal.objects.filter(request_key=key).first()
        if sos is None:
            raise
        can_read(request, sos)
        return Response(serialize(sos, viewer=citizen))
    # Gom cụm, chấm điểm và đọc ghi chú chạy nền: người gửi nhận phản hồi ngay,
    # Zone và phân tích AI xuất hiện sau đó (signal post_save tự recount Zone).
    try:
        from ai.sos_pipeline import schedule_new_sos
        schedule_new_sos(sos.pk)
        sos.refresh_from_db()
    except Exception:
        import logging
        logging.getLogger(__name__).exception('AI pipeline unavailable; SOS saved')
    return Response(serialize(sos, viewer=citizen), status=201)


@api_view(['GET'])
def sos_unread_count(request):
    if not admin(request.user):
        raise PermissionDenied('Chỉ quản trị viên được xem số SOS chưa đọc.')
    # Ca đã đóng hoặc bị loại tự động không còn việc để làm nên không tính là chưa xem.
    unread = SOSSignal.objects.filter(is_seen_by_admin=False).exclude(status__in=['RESOLVED', 'CANCELLED'])
    return Response({'count': unread.count()})


@api_view(['POST'])
def mark_sos_seen(request, pk):
    if not admin(request.user):
        raise PermissionDenied('Chỉ quản trị viên được đánh dấu đã xem SOS.')
    signals = SOSSignal.objects.filter(pk=pk)
    if not signals.filter(is_seen_by_admin=False).update(is_seen_by_admin=True):
        get_object_or_404(signals.only('pk'))
    return Response({'is_seen_by_admin': True})


@api_view(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
@permission_classes([AllowAny])
def detail(request, pk):
    with transaction.atomic():
        sos = get_object_or_404(SOSSignal.objects.select_for_update(), pk=pk)
        can_read(request, sos)
        if request.method == 'GET':
            return Response(serialize(sos, viewer=request.user))
        if request.method == 'DELETE':
            raise ValidationError('Yêu cầu được hủy có lý do, không xóa lịch sử.')
        action = request.data.get('action', '')
        note = str(request.data.get('message', '')).strip()[:4000]
        if not action:
            raise ValidationError('Cần chỉ định hành động thay vì sửa trạng thái trực tiếp.')
        owner = owns(request, sos)
        recount_zone_id = sos.zone_id
        if action in ['update', 'worsened', 'cancel', 'confirmed', 'still_need_help']:
            if not owner:
                raise PermissionDenied('Chỉ người gửi được thực hiện thao tác này.')
            if action in ['update', 'worsened', 'cancel'] and sos.status not in OPEN:
                raise ValidationError('Yêu cầu đã kết thúc.')
            if action != 'confirmed' and not note:
                raise ValidationError('Vui lòng nhập nội dung hoặc lý do.')
            if action == 'cancel':
                sos.status = 'CANCELLED'
            if action in ['confirmed', 'still_need_help'] and sos.status != 'RESOLVED':
                raise ValidationError('Chưa có kết quả cứu trợ để xác nhận.')
            if action == 'still_need_help':
                sos.status = 'PENDING'
                sos.assigned_mission = None
            if action == 'update':
                sos.note = '\n'.join(filter(None, [sos.note, note]))[-12000:]
            labels = {'update': 'Bổ sung thông tin', 'worsened': 'Tình hình xấu đi',
                'cancel': 'Không còn cần hỗ trợ', 'confirmed': 'Người gửi xác nhận đã được hỗ trợ',
                'still_need_help': 'Người gửi vẫn cần hỗ trợ; chờ phân công lại'}
            event(sos, action.upper(), f'{labels[action]}: {note}'.rstrip(': '), request.user)
        elif action in ['verify', 'request_info', 'update_supplies_needed']:
            if not admin(request.user):
                raise PermissionDenied('Chỉ admin được xác minh yêu cầu.')
            if action != 'update_supplies_needed' and not note:
                raise ValidationError('Cần ghi nội dung xác minh/yêu cầu bổ sung.')
            marked_fake_now = False
            if action == 'verify':
                target = request.data.get('verification_status')
                if target not in dict(SOSSignal._meta.get_field('verification_status').choices):
                    raise ValidationError('Trạng thái xác minh không hợp lệ.')
                previous = sos.verification_status
                sos.verification_status = target
                sos.verification_method = 'ADMIN'
                if target == 'INCORRECT':
                    marked_fake_now = previous != 'INCORRECT'
                    mission = sos.assigned_mission
                    if sos.status in OPEN:
                        sos.status = 'CANCELLED'
                    sos.zone = None
                    sos.assigned_mission = None
                    if mission:
                        from reporting.models import MissionEvent
                        MissionEvent.objects.create(
                            mission=mission,
                            actor=request.user,
                            message=f'SOS {sos.pk} bị loại khỏi nhiệm vụ vì admin xác định thông tin không chính xác.',
                        )
                elif previous == 'INCORRECT' and sos.status == 'CANCELLED':
                    sos.status = 'PENDING'
            elif action == 'update_supplies_needed':
                if 'supply_types' in request.data:
                    selected = request.data['supply_types']
                    if not isinstance(selected, list) or any(item not in SUPPLY_SELECTION_TYPES for item in selected):
                        raise ValidationError('Loại vật phẩm tiếp tế không hợp lệ.')
                    needs = dict(sos.supplies_needed) if isinstance(sos.supplies_needed, dict) else {}
                    needs.pop('supply_types', None)
                    for item in SUPPLY_SELECTION_TYPES:
                        if item not in selected or not needs.get(item):
                            needs.pop(item, None)
                    types_only = [
                        item for item in SUPPLY_SELECTION_TYPES if item in selected and item not in needs
                    ]
                    if needs and types_only:
                        needs['supply_types'] = types_only
                    sos.supplies_needed = needs or types_only
                else:
                    supplies = request.data.get('supplies_needed')
                    if not isinstance(supplies, dict):
                        raise ValidationError('Nhu cầu tiếp tế không hợp lệ.')
                    clean = {}
                    for item, qty in supplies.items():
                        try:
                            qty = int(qty)
                        except (ValueError, TypeError):
                            raise ValidationError(f'Số lượng {item} không hợp lệ.')
                        if qty < 0 or qty > 100000:
                            raise ValidationError('Số lượng nhu cầu phải từ 0 đến 100000.')
                        if qty:
                            clean[str(item)[:50]] = qty
                    sos.supplies_needed = clean
                note = note or 'Admin cập nhật nhu cầu tiếp tế.'
            event(sos, action.upper(), note, request.user)
        else:
            raise ValidationError('Hành động không hợp lệ.')
        sos.save()
        if action == 'request_info' and sos.citizen_id:
            from communications.notify import notify_user
            notify_user(
                sos.citizen,
                'Yêu cầu bổ sung thông tin SOS',
                f'Điều phối viên cần thêm thông tin cho yêu cầu SOS của bạn: {note}',
                category='sos_status',
                severity='WARNING',
            )
        elif action == 'verify' and target == 'VERIFIED' and sos.citizen_id:
            from communications.notify import notify_user
            notify_user(
                sos.citizen,
                'Yêu cầu SOS đã được xác minh',
                f'Yêu cầu SOS của bạn đã được điều phối viên xác minh. {note}'.strip(),
                category='sos_status',
                severity='LOW',
            )
        enforcement = _handle_fake_sos_escalation(sos, request.user, note) if action == 'verify' and locals().get('marked_fake_now') else None
        recount(recount_zone_id or sos.zone_id)
        if action == 'update':
            # Ghi chú đổi thì đọc lại bằng Model A/B (chạy nền sau khi commit).
            from ai.sos_pipeline import schedule_note_analysis
            schedule_note_analysis(sos.pk)
        payload = serialize(sos, viewer=request.user)
        if enforcement:
            payload['fake_sos_enforcement'] = enforcement
        return Response(payload)


@api_view(['POST'])
@permission_classes([AllowAny])
def image_upload(request, sos_id):
    sos = get_object_or_404(SOSSignal, pk=sos_id)
    if not owns(request, sos):
        raise PermissionDenied('Chỉ người gửi được tải ảnh lên yêu cầu.')
    if sos.images.count() >= 10:
        raise ValidationError('Tối đa 10 ảnh cho mỗi yêu cầu.')
    payload = request.data.dict() if hasattr(request.data, 'dict') else dict(request.data)
    serializer = SOSImageSerializer(data={**payload, 'sos': sos.pk})
    serializer.is_valid(raise_exception=True)
    serializer.save()
    event(sos, 'IMAGE', 'Người gửi bổ sung ảnh hiện trường.', request.user)
    return Response(serializer.data, status=201)
