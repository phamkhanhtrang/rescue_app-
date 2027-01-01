"""State transitions and ownership checks for rescue teams."""
import logging
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from accounts.models import User
from rescue_operations.models import SOSSignal, Zone
from rescue_operations.flow import OPEN, SUPPLY_SELECTION_TYPES, admin, event, operator, recount, serialize as sos_data
from .models import Mission, Resource, SupportRequest, MissionEvent
from .serializers import MissionSerializer, ResourceSerializer

logger = logging.getLogger(__name__)

BUSY = ['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP']
NEXT = {'PENDING_ACCEPTANCE': 'ACCEPTED', 'ACCEPTED': 'ON_MY_WAY', 'ON_MY_WAY': 'ACTIVE', 'NEEDS_HELP': 'ACTIVE'}


def _rescore_zone(zone_id):
    if not zone_id:
        return
    try:
        from ai.priority_scorer import run_priority_scoring
        run_priority_scoring(zone_ids=[str(zone_id)])
    except Exception:
        logger.exception('Không thể tính lại điểm ưu tiên cho zone %s', zone_id)


def _revoke_pending_invites_if_zone_full(zone, actor, exclude_mission_id=None):
    """Cancel remaining PENDING_ACCEPTANCE invites when a zone already has enough accepted teams."""
    if not zone or not (zone.rescuers_needed or 0):
        return 0
    active_count = Mission.objects.filter(
        zone=zone,
        status__in=['ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'],
    ).count()
    if active_count < zone.rescuers_needed:
        return 0

    pending_qs = Mission.objects.select_for_update(of=('self',)).select_related('rescuer').filter(
        zone=zone,
        status='PENDING_ACCEPTANCE',
    )
    if exclude_mission_id:
        pending_qs = pending_qs.exclude(pk=exclude_mission_id)

    pending_list = list(pending_qs)
    if not pending_list:
        return 0

    from communications.notify import notify_user
    now = timezone.now()
    for old_m in pending_list:
        for sos in old_m.assigned_sos.select_for_update().filter(status__in=OPEN):
            sos.assigned_mission = None
            sos.status = 'PENDING'
            sos.save(update_fields=['assigned_mission', 'status', 'updated_at'])
            event(sos, 'HANDOVER', 'Thu hồi lời mời cũ do khu vực đã có đủ đội hỗ trợ.', actor)
        old_m.status = 'CANCELLED'
        old_m.completed_at = now
        old_m.outcome_note = 'Khu vực đã có đủ đội hỗ trợ.'
        old_m.save(update_fields=['status', 'completed_at', 'outcome_note'])
        log(old_m, actor, 'Tự động thu hồi lời mời vì khu vực đã có đủ đội hỗ trợ.')
        if old_m.rescuer_id:
            notify_user(
                old_m.rescuer,
                f'Đã thu hồi lời mời: {zone.name}',
                f'Khu vực {zone.name} đã có đủ đội hỗ trợ, bạn không cần phản hồi lời mời này nữa.',
                category='system',
                severity='LOW',
                audience='RESCUER',
                zone=zone,
            )
    return len(pending_list)


def team_check(request, mission):
    if not operator(request.user) or (not admin(request.user) and mission.rescuer_id != request.user.pk):
        raise PermissionDenied('Bạn không phụ trách nhiệm vụ này.')


def mission_data(m):
    data = dict(MissionSerializer(m).data)
    data['sos'] = [sos_data(s, show_fake_warning=True) for s in m.assigned_sos.all()]
    data['events'] = list(m.events.values('id', 'message', 'created_at'))
    data['support_requests'] = list(m.support_requests.values('id', 'resource_type', 'quantity', 'note', 'status'))
    data['supporting_requests'] = list(m.supporting_requests.values('id', 'resource_type', 'quantity', 'note', 'status'))
    support_targets = SOSSignal.objects.none()
    if m.supporting_requests.exists():
        primary_ids = m.supporting_requests.values_list('mission_id', flat=True)
        support_targets = SOSSignal.objects.filter(assigned_mission_id__in=primary_ids, status__in=OPEN)
    data['support_target_sos'] = [sos_data(s, show_fake_warning=True) for s in support_targets]
    data['allocated_staff'] = m.allocated_staff
    data['allocated_vehicles'] = m.allocated_vehicles
    data['outcome_note'] = m.outcome_note
    return data


def log(m, user, message):
    MissionEvent.objects.create(mission=m, actor=user, message=message)


def do_create(request, zone_id, target_id, sos_ids=None, role='', supporting=None, note=''):
    from .anomalies import reclaim_timed_out_missions
    reclaim_timed_out_missions()
    # Consistent ordering: team -> zone -> requests. Team row protects cross-zone races.
    team = get_object_or_404(User.objects.select_for_update(), pk=target_id, role='RESCUER', is_active=True)
    if not admin(request.user) and team.pk != request.user.pk:
        raise PermissionDenied('Không được nhận việc thay đội khác.')
    zone = get_object_or_404(Zone.objects.select_for_update(), pk=zone_id) if zone_id else None
    if zone and zone.status not in ['ACTIVE', 'STABILIZING']:
        raise ValidationError('Vùng không còn mở nhận nhiệm vụ.')
    if not zone and supporting:
        raise ValidationError('Yêu cầu chi viện phải thuộc một vùng cứu hộ.')
    if not zone and not sos_ids:
        raise ValidationError('Nhiệm vụ ngoài vùng phải chỉ định SOS đơn lẻ.')
    if Mission.objects.filter(rescuer=team, status__in=BUSY).exists():
        raise ValidationError('Đội đang có nhiệm vụ chưa kết thúc.')
    resource = Resource.objects.filter(rescuer=team).order_by('-created_at').first()
    if not resource or not resource.confirmed_at:
        raise ValidationError('Đội cần khai báo và xác nhận nguồn lực trước khi nhận việc.')
    
    targets = []
    if sos_ids:
        qs = SOSSignal.objects.select_for_update().filter(
            status__in=OPEN,
        ).filter(
            Q(assigned_mission__isnull=True) | Q(assigned_mission__status='PENDING_ACCEPTANCE')
        ).exclude(verification_status='INCORRECT')
        qs = qs.filter(zone=zone) if zone else qs.filter(zone__isnull=True)
        qs = qs.filter(pk__in=sos_ids)
        targets = list(qs)
        if len(targets) != len(set(sos_ids)):
            raise ValidationError('Một số SOS đã có đội nhận, đã kết thúc hoặc không thuộc phạm vi đã chọn.')
    elif not supporting and sos_ids is not None:
        targets = []

    m = Mission.objects.create(zone=zone, rescuer=team, role=role,
        status='PENDING_ACCEPTANCE' if admin(request.user) else 'ACCEPTED',
        allocated_staff=resource.number_staff, allocated_vehicles=resource.vehicle_count,
        outcome_note=str(note or '').strip()[:4000])
    if not supporting and targets:
        from communications.notify import notify_user
        team_name = team.full_name or team.username or 'cứu hộ'
        displaced_mission_ids = set()
        for sos in targets:
            if sos.assigned_mission_id and sos.assigned_mission_id != m.pk:
                displaced_mission_ids.add(sos.assigned_mission_id)
            sos.assigned_mission = m
            if m.status == 'ACCEPTED':
                sos.status = 'ACKNOWLEDGED'
            sos.save()
            event(sos, 'ASSIGNED', 'Đã gửi thông báo hỗ trợ tới đội; ' + ('chờ xác nhận nhận việc.' if m.status == 'PENDING_ACCEPTANCE' else 'đội đã nhận.'), request.user)
            if sos.citizen_id:
                if m.status == 'ACCEPTED':
                    notify_user(
                        sos.citizen,
                        'Đội cứu hộ đã tiếp nhận yêu cầu SOS',
                        f'Đội {team_name} đã tiếp nhận yêu cầu SOS của bạn và đang chuẩn bị xuất phát.',
                        category='sos_status',
                        severity='LOW',
                    )
                else:
                    notify_user(
                        sos.citizen,
                        'Đã gửi thông báo hỗ trợ cho SOS',
                        f'Điều phối viên đã gửi thông báo hỗ trợ tới đội {team_name} xử lý yêu cầu SOS của bạn (đang chờ đội xác nhận).',
                        category='sos_status',
                        severity='LOW',
                    )
        for old_mid in displaced_mission_ids:
            old_m = Mission.objects.select_for_update(of=('self',)).select_related('rescuer').filter(pk=old_mid, status='PENDING_ACCEPTANCE').first()
            if old_m and not old_m.zone_id and not old_m.assigned_sos.exists():
                old_m.status = 'CANCELLED'
                old_m.completed_at = timezone.now()
                old_m.outcome_note = 'Đội khác đã tiếp nhận yêu cầu SOS này.'
                old_m.save(update_fields=['status', 'completed_at', 'outcome_note'])
                log(old_m, request.user, 'Tự động hủy lời mời vì đội khác đã tiếp nhận yêu cầu SOS.')
                if old_m.rescuer_id:
                    notify_user(
                        old_m.rescuer,
                        'Đã thu hồi lời mời hỗ trợ SOS',
                        'Yêu cầu SOS này đã có đội khác tiếp nhận, bạn không cần phản hồi lời mời nữa.',
                        category='system',
                        severity='LOW',
                        audience='RESCUER',
                    )
    if admin(request.user) and not supporting:
        from communications.notify import notify_user
        notify_user(
            team,
            f'Nhiệm vụ mới: {zone.name}' if zone else 'Mời tham gia hỗ trợ SOS mới',
            f'Ban chỉ huy đã gửi thông báo hỗ trợ tới đội của bạn phụ trách {zone.name if zone else "yêu cầu SOS đơn lẻ"}. Vui lòng vào mục Nhiệm vụ để xác nhận.',
            category='team_assigned',
            severity='HIGH',
            audience='RESCUER',
            zone=zone,
        )
    log(m, request.user, 'Đã mời tham gia hỗ trợ.' if admin(request.user) else 'Đội xác nhận nhận nhiệm vụ.')
    if m.zone_id and m.status == 'ACCEPTED':
        _revoke_pending_invites_if_zone_full(zone, request.user, exclude_mission_id=m.pk)
        zone_id = m.zone_id
        transaction.on_commit(lambda: _rescore_zone(zone_id))
    return m


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def create(request):
    if not operator(request.user):
        raise PermissionDenied('Chỉ admin và cứu hộ được tạo nhiệm vụ.')
    with transaction.atomic():
        note = request.data.get('notes') or request.data.get('outcome_note') or ''
        m = do_create(request, request.data.get('zone'),
            request.data.get('rescuer') if admin(request.user) else request.user.pk,
            request.data.get('sos_ids'), request.data.get('role', '')[:100], note=note)
        return Response(mission_data(m), status=201)


def _detail(request, pk, forced_action=None):
    with transaction.atomic():
        # Lock the team first, matching create/resource operations.
        probe = get_object_or_404(Mission, pk=pk)
        if probe.rescuer_id:
            User.objects.select_for_update().get(pk=probe.rescuer_id)
        m = get_object_or_404(Mission.objects.select_for_update(), pk=pk)
        team_check(request, m)
        if request.method == 'GET':
            return Response(mission_data(m))
        action = forced_action or request.data.get('action')
        target = request.data.get('status')
        note = str(request.data.get('message', '')).strip()[:4000]
        if action == 'next':
            target = NEXT.get(m.status)
        if action in ['leave', 'decline']:
            is_decline_pending = action == 'decline' and m.status == 'PENDING_ACCEPTANCE'
            if m.status not in BUSY or (not is_decline_pending and not note):
                raise ValidationError('Cần nhiệm vụ đang mở và lý do bàn giao/từ chối.')
            if is_decline_pending and not note:
                note = 'Đội đã từ chối đề nghị hỗ trợ.'
            previous_status = m.status
            from communications.notify import notify_user
            for sos in m.assigned_sos.select_for_update().filter(status__in=OPEN):
                sos.assigned_mission = None
                sos.status = 'PENDING'
                sos.save()
                event(sos, 'HANDOVER', f'Chờ phân công lại. Lý do: {note}', request.user)
                if sos.citizen_id:
                    notify_user(
                        sos.citizen,
                        'Yêu cầu SOS đang chờ gửi thông báo hỗ trợ mới',
                        f'Đội cứu hộ trước đó đã bàn giao lại nhiệm vụ ({note}). Hệ thống đang điều phối đội khác hỗ trợ bạn.',
                        category='sos_status',
                        severity='WARNING',
                    )
            m.status = 'CANCELLED'
            m.completed_at = timezone.now()
            m.outcome_note = note
            from .anomalies import log_abandoned_mission
            log_abandoned_mission(m, previous_status, note)
            # A withdrawing support team releases the request for another team.
            for support in m.supporting_requests.select_for_update().filter(status='ACCEPTED'):
                released = support.mission.status in BUSY
                support.status = 'OPEN' if released else 'CLOSED'
                support.supporting_mission = None
                support.save()
                if released and support.mission.rescuer_id:
                    notify_user(
                        support.mission.rescuer,
                        'Đội chi viện đã rút khỏi yêu cầu',
                        f'Đội chi viện đã bàn giao lại ({note}). Yêu cầu chi viện của bạn đã được mở lại để đội khác tiếp nhận.',
                        category='support_update',
                        severity='WARNING',
                        audience='RESCUER',
                    )
            # Requests from a cancelled primary mission no longer accept teams.
            m.support_requests.exclude(status='CLOSED').update(status='CLOSED')
        elif action == 'claim_sos':
            if m.status not in BUSY or not m.zone_id:
                raise ValidationError('Nhiệm vụ đã kết thúc hoặc chưa có vùng.')
            if m.supporting_requests.exists():
                raise ValidationError('Đội chi viện phối hợp với đội chính, không tự nhận thêm SOS chính.')
            target_sos_id = request.data.get('sos_id')
            target_sos_ids = request.data.get('sos_ids')
            if not target_sos_id and not target_sos_ids:
                raise ValidationError('Hãy chọn ít nhất một SOS cụ thể cần tiếp cận.')
            qs = SOSSignal.objects.select_for_update().filter(
                zone_id=m.zone_id,
                status__in=OPEN,
            ).filter(
                Q(assigned_mission__isnull=True) | Q(assigned_mission__status='PENDING_ACCEPTANCE')
            ).exclude(verification_status='INCORRECT')
            if target_sos_id:
                qs = qs.filter(pk=target_sos_id)
            elif target_sos_ids:
                qs = qs.filter(pk__in=target_sos_ids)
            candidates = list(qs)
            if not candidates:
                raise ValidationError('SOS đã có đội khác tiếp cận, đã kết thúc hoặc không thuộc vùng này.')
            from communications.notify import notify_user
            team_name = m.rescuer.full_name or m.rescuer.username or 'cứu hộ'
            for sos in candidates:
                sos.assigned_mission = m
                sos.status = 'IN_PROGRESS' if m.status in ['ACTIVE', 'NEEDS_HELP'] else 'ACKNOWLEDGED'
                sos.save()
                event(sos, 'ASSIGNED', 'Đội đã nhận phụ trách yêu cầu.', request.user)
                if sos.citizen_id:
                    notify_user(
                        sos.citizen,
                        'Đội cứu hộ đã tiếp nhận yêu cầu SOS',
                        f'Đội {team_name} đã nhận phụ trách yêu cầu SOS của bạn.',
                        category='sos_status',
                        severity='LOW',
                    )
        elif action == 'release_sos':
            if m.status not in BUSY:
                raise ValidationError('Nhiệm vụ đã kết thúc.')
            sos = get_object_or_404(m.assigned_sos.select_for_update(), pk=request.data.get('sos_id'))
            if sos.status not in OPEN:
                raise ValidationError('Chỉ có thể hủy nhận SOS chưa kết thúc.')
            sos.assigned_mission = None
            sos.status = 'PENDING'
            sos.save(update_fields=['assigned_mission', 'status', 'updated_at'])
            event(sos, 'HANDOVER', 'Đội đã hủy nhận SOS; chờ phân công lại.', request.user)
            if not m.zone_id and not m.assigned_sos.exists():
                m.status = 'CANCELLED'
                m.completed_at = timezone.now()
                m.outcome_note = 'Đội đã hủy nhận SOS đơn lẻ.'
                m.support_requests.exclude(status='CLOSED').update(status='CLOSED')
        elif action == 'resolve_sos':
            if m.status not in ['ACTIVE', 'NEEDS_HELP'] or not note:
                raise ValidationError('Cần đến hiện trường và ghi kết quả trước khi đóng SOS.')
            sos = get_object_or_404(m.assigned_sos.select_for_update(), pk=request.data.get('sos_id'))
            if sos.status not in OPEN:
                raise ValidationError('SOS không còn cần xử lý.')
            sos.status = 'RESOLVED'
            delivered = request.data.get('supplies_delivered')
            if delivered:
                raise ValidationError('Hãy ghi nhận tiếp tế trước, sau đó xác nhận hoàn thành SOS.')
            field_verdict = str(request.data.get('field_verdict') or '').strip().upper()
            if field_verdict:
                if field_verdict not in ('REAL', 'NOT_FOUND', 'FAKE'):
                    raise ValidationError('Kết luận hiện trường phải là REAL, NOT_FOUND hoặc FAKE.')
                sos.verification_method = 'RESCUER'
                sos.verification_status = 'VERIFIED' if field_verdict == 'REAL' else 'CHECKING'
            sos.save()
            event(sos, 'RESOLVED', f'Đội báo kết quả: {note}', request.user)
            if field_verdict:
                event(sos, 'FIELD_VERDICT', f'Kết luận hiện trường ({field_verdict}): {note}', request.user)
            if sos.citizen_id:
                from communications.notify import notify_user
                notify_user(
                    sos.citizen,
                    'Yêu cầu SOS đã được xử lý',
                    f'Đội cứu hộ đã ghi nhận hoàn thành hỗ trợ: {note}',
                    category='sos_status',
                    severity='LOW',
                )
            recount(sos.zone_id)
        elif action == 'deliver_supplies':
            if m.status not in ['ACTIVE', 'NEEDS_HELP']:
                raise ValidationError('Cần đến hiện trường trước khi ghi nhận tiếp tế.')
            allowed = m.assigned_sos.all()
            if m.supporting_requests.exists():
                primary_ids = m.supporting_requests.values_list('mission_id', flat=True)
                allowed = SOSSignal.objects.filter(assigned_mission_id__in=primary_ids)
            sos = get_object_or_404(allowed.select_for_update(), pk=request.data.get('sos_id'))
            delivered = request.data.get('supplies_delivered', {})
            if not delivered or not isinstance(delivered, dict):
                raise ValidationError('Dữ liệu hàng tiếp tế không hợp lệ.')
            clean = {}
            for item, qty in delivered.items():
                try:
                    qty = int(qty)
                except (ValueError, TypeError):
                    raise ValidationError(f'Số lượng {item} không hợp lệ.')
                if qty <= 0:
                    raise ValidationError('Số lượng giao phải lớn hơn 0.')
                clean[str(item)[:50]] = qty
            resource_probe = Resource.objects.filter(rescuer=m.rescuer).order_by('-created_at').first()
            if not resource_probe:
                raise ValidationError('Đội chưa có hồ sơ nguồn lực.')
            resource = Resource.objects.select_for_update().get(pk=resource_probe.pk)
            is_list_inventory = isinstance(resource.supplies, list)
            inventory_list = list(resource.supplies or []) if is_list_inventory else []
            inventory = {} if is_list_inventory else dict(resource.supplies or {})
            needed = sos.supplies_needed if isinstance(sos.supplies_needed, dict) else {}
            curr = sos.supplies_delivered or {}
            for item, qty in clean.items():
                if is_list_inventory:
                    if item not in inventory_list:
                        raise ValidationError(f'Nguồn lực của đội chưa khai báo {item}.')
                elif int(inventory.get(item, 0) or 0) < qty:
                    raise ValidationError(f'Nguồn lực của đội không đủ {item}.')
                has_quantity = item in needed and (needed[item] is not None or item not in SUPPLY_SELECTION_TYPES)
                if has_quantity:
                    remaining = max(0, int(needed[item] or 0) - int(curr.get(item, 0) or 0))
                    if qty > remaining:
                        raise ValidationError(f'{item} chỉ còn thiếu {remaining}.')
                if not is_list_inventory:
                    inventory[item] = int(inventory.get(item, 0) or 0) - qty
                curr[item] = int(curr.get(item, 0) or 0) + qty
            sos.supplies_delivered = curr
            sos.save(update_fields=['supplies_delivered'])
            if not is_list_inventory:
                resource.supplies = inventory
                resource.save(update_fields=['supplies', 'updated_at'])
            item_summary = ', '.join(f'{k}: {v}' for k, v in clean.items())
            event(sos, 'SUPPLIES', f'Đội đã tiếp tế: {item_summary}. {note}'.strip(), request.user)
        elif action == 'support':
            if m.status not in ['ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP'] or not note:
                raise ValidationError('Cần nhiệm vụ đang thực hiện và lý do chi viện.')
            try:
                qty = int(request.data.get('quantity', 1))
            except (ValueError, TypeError):
                raise ValidationError('Số lượng không hợp lệ.')
            resource_type = str(request.data.get('resource_type', '')).strip()[:100]
            if qty < 1 or qty > 1000 or not resource_type:
                raise ValidationError('Cần loại nguồn lực và số lượng từ 1 đến 1000.')
            SupportRequest.objects.create(mission=m, quantity=qty, resource_type=resource_type, note=note)
            from communications.models import Notification
            team_name = getattr(getattr(m.rescuer, 'rescuer_profile', None), 'unit_name', None) or getattr(m.rescuer, 'full_name', 'Đội cứu hộ')
            zone_label = m.zone.name if m.zone else 'nhiệm vụ đơn lẻ'
            Notification.objects.create(
                mission=m,
                zone=m.zone,
                title=f'Yêu cầu chi viện từ {team_name}',
                message=f'Khu vực: {zone_label} · Cần: {qty} {resource_type}. Lý do: {note}',
            )
        elif action == 'close_support':
            support = get_object_or_404(SupportRequest, pk=request.data.get('support_id'), mission=m)
            if not note:
                raise ValidationError('Cần ghi kết quả chi viện.')
            support.status = 'CLOSED'
            support.save()
        elif action == 'complete' or target == 'COMPLETED':
            if m.status not in ['ACTIVE', 'NEEDS_HELP']:
                raise ValidationError('Đội phải tới hiện trường trước khi báo hoàn thành.')
            if m.assigned_sos.filter(status__in=OPEN).exists():
                raise ValidationError('Còn SOS chưa xử lý. Hãy xử lý hoặc bàn giao.')
            if not m.assigned_sos.exists() and not m.supporting_requests.exists():
                raise ValidationError('Đội chưa nhận SOS nào. Hãy chọn SOS cần xử lý hoặc rời vùng có lý do.')
            if m.support_requests.exclude(status='CLOSED').exists():
                raise ValidationError('Cần đóng các yêu cầu chi viện trước khi hoàn thành.')
            m.status = 'COMPLETED'
            m.completed_at = timezone.now()
            m.outcome_note = note or 'Hoàn thành nhiệm vụ.'
        elif action == 'needs_help' or target == 'NEEDS_HELP':
            if m.status not in ['ON_MY_WAY', 'ACTIVE']:
                raise ValidationError('Chỉ nhiệm vụ đang di chuyển hoặc ở hiện trường mới có thể xin chi viện.')
            if not note:
                raise ValidationError('Vui lòng nêu rõ lý do hoặc tình huống cần chi viện.')
            m.status = 'NEEDS_HELP'
            m.outcome_note = f"[CẦN CHI VIỆN KHẨN CẤP]: {note}"
            from communications.models import Notification
            team_name = getattr(getattr(m.rescuer, 'rescuer_profile', None), 'unit_name', None) or getattr(m.rescuer, 'full_name', 'Đội cứu hộ')
            zone_label = m.zone.name if m.zone else 'nhiệm vụ đơn lẻ'
            Notification.objects.create(
                mission=m,
                zone=m.zone,
                title=f'Khẩn cấp: {team_name} cần viện trợ',
                message=f'Khu vực: {zone_label}. Nội dung: {note}',
            )
        elif action in ['resume', 'active'] or (target == 'ACTIVE' and m.status == 'NEEDS_HELP'):
            m.status = 'ACTIVE'
            if note:
                m.outcome_note = f"[TIẾP TỤC XỬ LÝ]: {note}"
        elif target and target == NEXT.get(m.status):
            m.status = target
            from communications.notify import notify_user
            status_titles = {
                'ACCEPTED': 'Đội cứu hộ đã xác nhận nhiệm vụ',
                'ON_MY_WAY': 'Đội cứu hộ đang di chuyển tới bạn',
                'ACTIVE': 'Đội cứu hộ đã đến hiện trường',
            }
            status_msgs = {
                'ACCEPTED': 'Đội đã nhận nhiệm vụ.',
                'ON_MY_WAY': 'Đội bắt đầu di chuyển.',
                'ACTIVE': 'Đội đã đến, đang hỗ trợ.',
            }
            for sos in m.assigned_sos.select_for_update().filter(status__in=OPEN):
                sos.status = 'ACKNOWLEDGED' if target in ['ACCEPTED', 'ON_MY_WAY'] else 'IN_PROGRESS'
                sos.save()
                event(sos, target, status_msgs[target], request.user)
                if sos.citizen_id:
                    notify_user(
                        sos.citizen,
                        status_titles[target],
                        status_msgs[target],
                        category='sos_status',
                        severity='LOW',
                    )
        else:
            raise ValidationError('Không được chuyển trạng thái theo thứ tự này.')
        m.save()
        labels = {'leave': 'Đã bàn giao/rút khỏi nhiệm vụ', 'decline': 'Đã từ chối nhiệm vụ',
            'claim_sos': 'Đã nhận SOS chưa phân công', 'resolve_sos': 'Đã ghi kết quả xử lý SOS',
            'release_sos': 'Đã hủy nhận SOS; chờ phân công lại',
            'deliver_supplies': 'Đã ghi nhận tiếp tế hàng hóa',
            'support': 'Đã yêu cầu chi viện', 'close_support': 'Đã đóng nhu cầu chi viện',
            'complete': 'Đã hoàn thành nhiệm vụ', 'ACCEPTED': 'Đã nhận nhiệm vụ',
            'ON_MY_WAY': 'Đang di chuyển', 'ACTIVE': 'Đã đến hiện trường', 'COMPLETED': 'Đã hoàn thành nhiệm vụ',
            'needs_help': 'Báo động cần chi viện khẩn cấp', 'NEEDS_HELP': 'Cần chi viện khẩn cấp',
            'resume': 'Đã nhận hỗ trợ, tiếp tục xử lý'}
        key = target if action == 'next' or not action else action
        log(m, request.user, f'{labels.get(key, key)}: {note}'.rstrip(': '))
        if m.zone_id and key == 'ACCEPTED':
            _revoke_pending_invites_if_zone_full(m.zone, request.user, exclude_mission_id=m.pk)
        if m.zone_id and key in ('ACCEPTED', 'leave', 'decline', 'complete', 'COMPLETED', 'resolve_sos', 'release_sos'):
            zone_id = m.zone_id
            transaction.on_commit(lambda: _rescore_zone(zone_id))
        return Response(mission_data(m))


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def complete(request, pk):
    return _detail(request, pk, 'complete')


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def leave(request, pk):
    return _detail(request, pk, 'leave')


@api_view(['GET', 'POST', 'PUT', 'PATCH'])
@permission_classes([IsAuthenticated])
def detail(request, pk):
    return _detail(request, pk)


@api_view(['GET', 'PUT', 'POST'])
@permission_classes([IsAuthenticated])
def resource_current(request):
    if not operator(request.user):
        raise PermissionDenied('Chỉ đội cứu hộ và admin được truy cập.')
    target_id = (request.query_params.get('rescuer_id') or request.data.get('rescuer')) if admin(request.user) else request.user.pk
    with transaction.atomic():
        team = get_object_or_404(User.objects.select_for_update(), pk=target_id, role='RESCUER')
        current = Resource.objects.filter(rescuer=team).order_by('-created_at').first()
        busy = Mission.objects.filter(rescuer=team, status__in=BUSY)
        if request.method in ['PUT', 'POST']:
            if busy.exists():
                if current is None:
                    raise ValidationError('Nguồn lực đang được dành cho nhiệm vụ. Kết thúc/bàn giao trước khi thay đổi.')
                if 'specialties' in request.data:
                    new_specs = request.data.get('specialties')
                    existing_specs = set(current.specialties or [])
                    if not isinstance(new_specs, list) or not existing_specs.issubset(set(new_specs)):
                        raise ValidationError('Đang trong nhiệm vụ: không thể xóa bớt chuyên môn đã khai báo.')
                payload = {k: v for k, v in request.data.items() if k in ['supplies', 'specialties']}
            else:
                payload = {k: v for k, v in request.data.items() if k in [
                    'vehicle_type', 'vehicle_count', 'number_staff', 'specialties', 'supplies', 'is_available']}
            serializer = ResourceSerializer(current, data=payload, partial=bool(current))
            serializer.is_valid(raise_exception=True)
            current = serializer.save(rescuer=team, confirmed_at=timezone.now(), verification_status='SELF_DECLARED')
        data = dict(ResourceSerializer(current).data) if current else None
        return Response({'resource': data, 'reserved': busy.exists(),
            'allocated_staff': sum(m.allocated_staff for m in busy),
            'allocated_vehicles': sum(m.allocated_vehicles for m in busy),
            'legacy_records': max(0, Resource.objects.filter(rescuer=team).count() - 1),
            'needs_confirmation': current is None or current.confirmed_at is None})


@api_view(['GET', 'PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def resource_legacy(request, pk):
    resource = get_object_or_404(Resource, pk=pk)
    if not admin(request.user) and resource.rescuer_id != request.user.pk:
        raise PermissionDenied('Không có quyền truy cập nguồn lực này.')
    if request.method != 'GET':
        raise ValidationError('Hãy cập nhật hồ sơ nguồn lực hiện tại; không sửa/xóa bản khai cũ.')
    return Response(ResourceSerializer(resource).data)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def support_list(request):
    if not operator(request.user):
        raise PermissionDenied('Chỉ đội cứu hộ và admin được truy cập.')
    if request.method == 'POST':
        with transaction.atomic():
            target_id = request.data.get('rescuer') if admin(request.user) else request.user.pk
            if not target_id:
                raise ValidationError('Admin cần chọn đội nhận chi viện.')
            # Acquire team before locking support to maintain a single order.
            User.objects.select_for_update().get(pk=target_id, role='RESCUER', is_active=True)
            s = get_object_or_404(SupportRequest.objects.select_for_update(), pk=request.data.get('id'), status='OPEN')
            if s.mission.rescuer_id == target_id:
                raise ValidationError('Không thể nhận chi viện cho chính mình.')
            if s.mission.status not in BUSY:
                raise ValidationError('Nhiệm vụ nguồn đã kết thúc; cần admin điều phối lại.')
            m = do_create(request, s.mission.zone_id, target_id, role='Hỗ trợ', supporting=s)
            s.status = 'ACCEPTED'
            s.supporting_mission = m
            s.save()
            from communications.notify import notify_user
            supporting_team_name = m.rescuer.full_name or m.rescuer.username or 'cứu hộ'
            if s.mission.rescuer_id:
                notify_user(
                    s.mission.rescuer,
                    'Đã có đội nhận chi viện cho bạn',
                    f'Đội {supporting_team_name} đã chấp nhận yêu cầu chi viện ({s.resource_type} x{s.quantity}) và đang phối hợp hỗ trợ.',
                    category='support_update',
                    severity='LOW',
                    audience='RESCUER',
                )
            if admin(request.user):
                requester_name = s.mission.rescuer.full_name or s.mission.rescuer.username or 'đội bạn'
                zone_label = s.mission.zone.name if s.mission.zone else 'hiện trường'
                notify_user(
                    m.rescuer,
                    'Mời chi viện đồng đội',
                    f'Ban chỉ huy đã gửi thông báo mời đội bạn chi viện cho {requester_name} tại {zone_label}.',
                    category='team_assigned',
                    severity='HIGH',
                    audience='RESCUER',
                )
            return Response(mission_data(m), status=201)
    rows = SupportRequest.objects.exclude(status='CLOSED').select_related(
        'mission', 'mission__zone', 'mission__rescuer', 'supporting_mission__rescuer'
    )
    zone_id = request.query_params.get('zone') or request.query_params.get('zone_id')
    if zone_id:
        rows = rows.filter(mission__zone_id=zone_id)
    return Response({'results': [{'id': s.pk, 'zone': s.mission.zone_id,
        'zone_name': s.mission.zone.name if s.mission.zone else '', 'rescuer': s.mission.rescuer_id,
        'rescuer_name': s.mission.rescuer.full_name if s.mission.rescuer else '',
        'supporting_rescuer': s.supporting_mission.rescuer_id if s.supporting_mission else None,
        'supporting_rescuer_name': s.supporting_mission.rescuer.full_name if s.supporting_mission and s.supporting_mission.rescuer else '',
        'resource_type': s.resource_type, 'quantity': s.quantity, 'note': s.note,
        'status': s.status, 'created_at': s.created_at}
        for s in rows]})
