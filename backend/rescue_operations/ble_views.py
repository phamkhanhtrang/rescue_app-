"""API đồng bộ SOS thu qua Bluetooth và relay BLE ảo để demo."""
import logging
import re
import time

from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from .models import SOSSignal

logger = logging.getLogger(__name__)


# ─── BLE OFFLINE BULK SYNC (STORE-AND-FORWARD) ───────────────

BLE_SYNC_MAX_PACKETS = 200
BLE_SEVERITY_LABELS = {1: 'Cần hỗ trợ', 2: 'Khẩn cấp', 3: 'Nguy kịch'}


def _reverse_geocode_address(lat, lng):
    """Tra ngược tọa độ GPS ra địa chỉ cụ thể (không làm gián đoạn sync nếu lỗi/timeout)."""
    if not lat or not lng or (abs(float(lat)) < 1e-6 and abs(float(lng)) < 1e-6):
        return ''
    try:
        import urllib.request
        import json as _json
        url = (
            f"https://nominatim.openstreetmap.org/reverse"
            f"?lat={float(lat)}&lon={float(lng)}&format=jsonv2&accept-language=vi"
        )
        req = urllib.request.Request(url, headers={'User-Agent': 'GuardianPulseRescueApp/1.0'})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            data = _json.loads(resp.read().decode('utf-8'))
            return str(data.get('display_name') or '')[:500]
    except Exception:
        return ''


def _resolve_ble_citizen(item, actor):
    """Đối chiếu tài khoản User từ citizen_id, contact_phone hoặc chính actor đang đăng nhập."""
    import uuid as _uuid
    from accounts.models import User

    raw_phone = ''.join(ch for ch in str(item.get('contact_phone') or '') if ch.isdigit())[:20]
    raw_cid = str(item.get('citizen_id') or '').strip()
    matched = None

    if raw_cid:
        try:
            _uuid.UUID(raw_cid)
            matched = User.objects.filter(id=raw_cid).first()
        except (ValueError, TypeError):
            matched = None

    if matched is None and item.get('is_own_beacon') and actor is not None:
        matched = actor

    if matched is None and raw_phone:
        matched = User.objects.filter(phone=raw_phone).first()

    # Khách tự nhập tên thì giữ tên đó: số điện thoại có thể là của người khác trong nhà.
    given_name = ' '.join(str(item.get('contact_name') or '').split())[:100]
    contact_name = given_name or (matched.full_name if matched else '') or ''
    contact_phone = (matched.phone if matched and matched.phone else raw_phone)[:20]
    home_address = (matched.address if matched and matched.address else '')[:500]
    return matched, contact_name, contact_phone, home_address


BLE_NEEDS = {'RESCUE', 'MEDICAL', 'FOOD', 'OTHER'}
BLE_UNKNOWN_NEED = 'Cứu nạn Ngoại tuyến BLE'  # phao đời cũ không gửi loại nhu cầu
BLE_GEOCODE_BUDGET_SECONDS = 6  # app chờ tối đa 15 giây; hết giờ thì để trống, admin vẫn có tọa độ
BLE_ADDRESS_REFRESH_METERS = 200


def _with_description(note, description):
    """Đặt dòng mô tả của người gửi ngay sau dòng mức độ, thay mô tả cũ nếu có."""
    note = re.sub(r'\n?Mô tả: [^\n]*', '', note or '').strip()
    if not description:
        return note
    head = re.match(r'(?:\[BLE Offline Grid\][^\n]*?)?Mức độ: [^.\n]*\.', note)
    if head is None:
        return f'Mô tả: {description}\n{note}'.strip()
    return f'{head.group()}\nMô tả: {description}\n{note[head.end():].strip()}'.strip()


# App giữ tin chưa gửi tới khi có mạng, có thể nhiều ngày; phao phát lại tối đa 24 giờ.
BLE_MAX_PACKET_AGE_SECONDS = 30 * 24 * 3600
BLE_LATE_NOTE_SECONDS = 3600  # tin tới trễ hơn mức này thì ghi rõ cho người trực
BLE_MAX_MINUTES_ACTIVE = 24 * 60
# Độ tin của vị trí: GPS của chính phao > vị trí máy nghe được phao > chưa rõ.
BLE_LOCATION_RANK = {'UNKNOWN': 0, 'NEARBY': 1, 'GPS': 2}


def _finite_number(value):
    import math
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _ble_location(packet, item):
    """(lat, lng, nguồn). Phao chưa có GPS thì lấy vị trí máy nghe được nó (trong tầm vài chục mét)."""
    if packet['lat'] is not None:
        return packet['lat'], packet['lng'], 'GPS'
    lat, lng = _finite_number(item.get('heard_lat')), _finite_number(item.get('heard_lng'))
    if lat is None or lng is None or abs(lat) > 90 or abs(lng) > 180 or (lat == 0 and lng == 0):
        return None, None, 'UNKNOWN'
    return round(lat, 6), round(lng, 6), 'NEARBY'


def _ble_packet_is_stale(needs, packet, observed_at):
    """
    Gói này được nghe trước gói đã lưu? So thời điểm nghe được; app bản cũ không gửi tuổi gói
    thì so số phút từ lúc bật phao nằm sẵn trong gói.
    """
    from django.utils.dateparse import parse_datetime
    from .ble_protocol import PacketError, decode_sos_packet
    try:
        saved_at = parse_datetime(str(needs.get('ble_observed_at') or ''))
    except ValueError:
        saved_at = None
    if observed_at is not None and saved_at is not None:
        return observed_at < saved_at
    try:
        return packet['minutes_active'] < decode_sos_packet(needs.get('raw_hex'))['minutes_active']
    except PacketError:
        return False


@api_view(['POST'])
@permission_classes([AllowAny])
def bulk_offline_sync(request):
    """
    Đồng bộ các gói SOS thu được qua BLE khi thiết bị có mạng trở lại (Store-and-Forward).

    Bất kỳ máy nào (kể cả người dân chưa đăng nhập) cũng được chuyển tiếp gói SOS, nhưng
    SOS tạo ra luôn ở trạng thái chờ xử lý và chưa xác minh. Chỉ tài khoản cứu hộ / quản trị đã
    đăng nhập, hoặc chính chủ phao (kèm owner_secret), mới được đánh dấu RESOLVED. Mỗi phao cứu sinh chỉ tạo đúng một SOS.

    CANCELLED = chủ phao báo đã an toàn. ID phao phát công khai qua sóng nên không đủ để hủy:
    phải kèm owner_secret khớp với ID, hoặc là tài khoản đã gửi SOS đó.

    Trường tùy chọn của mỗi gói: age_seconds (gói được nghe cách đây bao lâu, để gói cũ tới muộn
    không ghi đè dữ liệu mới), heard_lat / heard_lng (vị trí máy nghe được, dùng khi phao chưa có GPS),
    emergency_type, description, contact_name (loại nhu cầu, mô tả và tên người gửi phát kèm phao).
    """
    from datetime import timedelta, timezone as dt_timezone
    from django.db import IntegrityError, transaction
    from django.utils import timezone
    from .ble_protocol import PacketError, decode_sos_packet, request_key_for, sos_id_from_secret
    from .flow import event, operator, recount
    from ai.clustering import haversine_m

    device_id = str(request.data.get('device_id') or 'UNKNOWN_DEVICE')[:64]
    packets = request.data.get('packets', [])
    if not isinstance(packets, list) or not packets:
        return Response({'error': 'Danh sách packets rỗng hoặc không đúng định dạng.'}, status=status.HTTP_400_BAD_REQUEST)
    if len(packets) > BLE_SYNC_MAX_PACKETS:
        return Response({'error': f'Mỗi lần chỉ đồng bộ tối đa {BLE_SYNC_MAX_PACKETS} gói tin.'}, status=status.HTTP_400_BAD_REQUEST)

    can_resolve = operator(request.user)
    actor = request.user if request.user.is_authenticated else None
    synced_items, rejected, created_any = [], [], False
    geocode_until = time.monotonic() + BLE_GEOCODE_BUDGET_SECONDS

    def locate(at_lat, at_lng):
        return _reverse_geocode_address(at_lat, at_lng) if time.monotonic() < geocode_until else ''

    for idx, item in enumerate(packets):
        try:
            if not isinstance(item, dict):
                raise PacketError('Phần tử không đúng định dạng.')
            packet = decode_sos_packet(item.get('hex_packet', ''))
        except PacketError as exc:
            rejected.append({'index': idx, 'reason': str(exc)})
            continue

        wants_resolved = str(item.get('status', 'PENDING')).upper() == 'RESOLVED'
        wants_cancel = str(item.get('status', '')).upper() == 'CANCELLED'
        has_secret = (wants_cancel or wants_resolved) and sos_id_from_secret(item.get('owner_secret')) == packet['sos_id']
        # Đội cứu hộ báo đã cứu, hoặc chính chủ phao xác nhận đã được cứu.
        resolve = wants_resolved and (can_resolve or has_secret)
        resolved_text = 'Đã cứu nạn (ghi nhận ngoại tuyến).' if can_resolve else 'Người gửi xác nhận đã được cứu an toàn.'
        cancel_ignored = False
        note_extra = str(item.get('note') or '').strip()[:500]
        try:
            rssi = int(item.get('rssi'))
        except (TypeError, ValueError):
            rssi = None

        age = _finite_number(item.get('age_seconds'))
        observed_at = None
        if age is not None:
            observed_at = timezone.now() - timedelta(seconds=min(max(age, 0), BLE_MAX_PACKET_AGE_SECONDS))
        late_note = ''
        if observed_at is not None and age >= BLE_LATE_NOTE_SECONDS:
            heard_vn = observed_at.astimezone(dt_timezone(timedelta(hours=7)))  # giờ Việt Nam; máy chủ chạy UTC
            late_note = f"Tin tới trễ do mất mạng, nghe được phao lúc {heard_vn:%H:%M %d/%m/%Y}. "
        lat, lng, location_kind = _ble_location(packet, item)

        ble_meta = {
            'has_elderly': packet['has_elderly'],
            'has_children': packet['has_children'],
            'has_injury': packet['has_injury'],
            'ble_sos_id': packet['sos_id'],
            'ble_severity': packet['severity'],
            'ble_rssi': rssi,
            'carrier_device': device_id,
            'synced_offline': True,
            'raw_hex': packet['hex'],
            'ble_observed_at': observed_at.isoformat() if observed_at else None,
        }
        key = request_key_for(packet['sos_id'])
        need = str(item.get('emergency_type') or '').upper()
        need = need if need in BLE_NEEDS else None
        # None: máy chuyển tiếp chưa nghe được mô tả; chuỗi rỗng: người gửi không điền.
        description = item.get('description')
        if description is not None:
            description = ' '.join(str(description).split())[:200]
        matched_user, contact_name, contact_phone, home_address = _resolve_ble_citizen(item, actor)
        if wants_cancel and not has_secret and not SOSSignal.objects.filter(request_key=key).exists():
            rejected.append({'index': idx, 'reason': 'Không xác nhận được chủ phao để hủy SOS.'})
            continue

        try:
            with transaction.atomic():
                action = None
                sos_signal = SOSSignal.objects.select_for_update().filter(request_key=key).first()
                if sos_signal is None:
                    # Địa chỉ phải là nơi đang gặp nạn; địa chỉ đăng ký chỉ lưu riêng để tham khảo.
                    resolved_addr = '' if wants_cancel else locate(lat, lng)
                    try:
                        with transaction.atomic():
                            sos_signal = SOSSignal.objects.create(
                                request_key=key,
                                citizen=matched_user,
                                signal_type='SOS',
                                # Hủy trước khi SOS lên tới máy chủ: vẫn ghi lại để máy khác
                                # chuyển tiếp gói cũ sau này không mở ra một SOS mới.
                                status='CANCELLED' if wants_cancel else 'RESOLVED' if resolve else 'PENDING',
                                location_lat=lat,
                                location_lng=lng,
                                address=resolved_addr,
                                contact_name=contact_name,
                                contact_phone=contact_phone,
                                people_count=packet['people_count'],
                                emergency_type=need or BLE_UNKNOWN_NEED,
                                note=_with_description(
                                    f"Mức độ: {BLE_SEVERITY_LABELS[packet['severity']]}. {late_note}{note_extra}".strip(),
                                    description,
                                ),
                                location_source='BLE_OFFLINE',
                                verification_status='VERIFIED' if resolve and can_resolve else 'UNVERIFIED',
                                supplies_needed={**ble_meta, 'ble_location': location_kind,
                                                 'ble_home_address': home_address},
                            )
                            if observed_at is not None:
                                # Thời điểm cầu cứu là lúc bật phao, không phải lúc máy chuyển tiếp có mạng.
                                sos_signal.sent_at = observed_at - timedelta(
                                    minutes=min(packet['minutes_active'], BLE_MAX_MINUTES_ACTIVE))
                                sos_signal.save(update_fields=['sent_at'])
                        action = 'CREATED'
                        created_any = created_any or not wants_cancel
                        event(sos_signal, 'CREATED', f'Nhận SOS qua phao Bluetooth (mã máy gửi lên: {device_id}).', actor)
                        if resolve:
                            event(sos_signal, 'RESOLVED', note_extra or resolved_text, actor)
                        if wants_cancel:
                            event(sos_signal, 'CANCEL', 'Người gửi báo đã an toàn và tắt phao Bluetooth.', actor)
                    except IntegrityError:
                        # Một máy khác vừa đồng bộ cùng phao này.
                        sos_signal = SOSSignal.objects.select_for_update().get(request_key=key)

                if action is None:
                    if sos_signal.status in ('RESOLVED', 'CANCELLED'):
                        action = 'UNCHANGED'
                    elif wants_cancel:
                        is_owner = actor is not None and sos_signal.citizen_id == actor.pk
                        if has_secret or is_owner:
                            sos_signal.status = 'CANCELLED'
                            sos_signal.save(update_fields=['status'])
                            event(sos_signal, 'CANCEL', 'Người gửi báo đã an toàn và tắt phao Bluetooth.', actor)
                            action = 'CANCELLED'
                        else:
                            action, cancel_ignored = 'UNCHANGED', True
                    else:
                        needs = sos_signal.supplies_needed or {}
                        if isinstance(needs, list):
                            needs = {'supply_types': needs}
                        stale = _ble_packet_is_stale(needs, packet, observed_at)
                        saved_kind = needs.get('ble_location') or ('GPS' if sos_signal.location_lat is not None else 'UNKNOWN')
                        rank, saved_rank = BLE_LOCATION_RANK[location_kind], BLE_LOCATION_RANK.get(saved_kind, 0)
                        if rank > saved_rank or (rank == saved_rank and not stale):
                            if sos_signal.location_lat is None or (lat is not None and haversine_m(
                                    float(sos_signal.location_lat), float(sos_signal.location_lng), lat, lng,
                            ) > BLE_ADDRESS_REFRESH_METERS):
                                sos_signal.address = ''  # đã sang chỗ khác: tra lại bên dưới
                            sos_signal.location_lat, sos_signal.location_lng = lat, lng
                            saved_kind = location_kind
                        if not stale:
                            sos_signal.people_count = packet['people_count']
                            # App bản cũ không gửi tuổi gói: giữ mốc thời gian đã biết.
                            needs = {**needs, **ble_meta,
                                     'ble_observed_at': ble_meta['ble_observed_at'] or needs.get('ble_observed_at')}
                        home_address = home_address or needs.get('ble_home_address') or ''
                        sos_signal.supplies_needed = {**needs, 'ble_location': saved_kind, 'ble_home_address': home_address}
                        if need and (not stale or sos_signal.emergency_type == BLE_UNKNOWN_NEED):
                            sos_signal.emergency_type = need
                        if description is not None and (not stale or 'Mô tả: ' not in (sos_signal.note or '')):
                            sos_signal.note = _with_description(sos_signal.note, description)
                        if matched_user and not sos_signal.citizen:
                            sos_signal.citizen = matched_user
                        if contact_name and not sos_signal.contact_name:
                            sos_signal.contact_name = contact_name
                        if contact_phone and not sos_signal.contact_phone:
                            sos_signal.contact_phone = contact_phone
                        # Bản trước ghi địa chỉ đăng ký vào đây, dễ dẫn đội tới sai chỗ.
                        if not sos_signal.address or sos_signal.address == home_address:
                            sos_signal.address = locate(sos_signal.location_lat, sos_signal.location_lng)
                        if resolve:
                            sos_signal.status = 'RESOLVED'
                            if can_resolve:
                                sos_signal.verification_status = 'VERIFIED'
                            event(sos_signal, 'RESOLVED', note_extra or resolved_text, actor)
                        if note_extra and note_extra not in (sos_signal.note or ''):
                            sos_signal.note = f"{sos_signal.note or ''}\nCập nhật: {note_extra}".strip()
                        sos_signal.save()
                        action = 'UPDATED'
                    if action != 'UNCHANGED' and sos_signal.status in ('RESOLVED', 'CANCELLED'):
                        recount(sos_signal.zone_id)  # vùng trên bản đồ cũng phải giảm số người, tự đóng khi hết SOS
        except Exception as exc:
            logger.exception(f"Lỗi khi lưu gói tin offline #{idx}: {exc}")
            rejected.append({'index': idx, 'reason': 'Lỗi máy chủ khi lưu gói tin.', 'retry': True})
            continue

        synced_items.append({
            'index': idx,
            'sos_id': str(sos_signal.id),
            'ble_sos_id': packet['sos_id'],
            'action': action,
            'status': sos_signal.status,
            'lat': lat,
            'lng': lng,
            'people_count': packet['people_count'],
            'resolve_ignored': wants_resolved and not resolve,
            'cancel_ignored': cancel_ignored,
        })

    if created_any:
        try:
            # Gói BLE không có ghi chú tự do nên chỉ cần gom cụm + chấm điểm (chạy nền).
            from ai.sos_pipeline import schedule_new_sos
            schedule_new_sos()
        except Exception as exc:
            logger.error(f"[AI Trigger] Không xếp được tác vụ AI sau BLE sync: {exc}")

    return Response({
        'status': 'SUCCESS',
        'device_id': device_id,
        'total_received': len(packets),
        'synced_count': len(synced_items),
        'synced_items': synced_items,
        'rejected': rejected,
        'errors': [f"Gói tin #{r['index']}: {r['reason']}" for r in rejected],
    })


# ─── VIRTUAL BLE RELAY (CHỈ ĐỂ DEMO / TEST KHI KHÔNG CÓ SÓNG BLE THẬT) ───────
# Giả lập "không gian vô tuyến": mỗi thiết bị đăng gói tin đang quảng bá, thiết bị
# khác đọc về. Dùng cho Expo Go, trình duyệt web và iOS. Tắt ở môi trường production.

BLE_RELAY_CACHE_KEY = 'ble_virtual_relay_v2'
BLE_RELAY_MAX_TTL = 30
BLE_RELAY_MAX_ENTRIES = 500


def _ble_relay_enabled():
    from django.conf import settings
    return bool(getattr(settings, 'BLE_VIRTUAL_RELAY_ENABLED', settings.DEBUG))


@api_view(['GET', 'POST', 'DELETE'])
@permission_classes([AllowAny])
def ble_virtual_relay(request):
    """
    POST   {device_id, slot, hex, ttl}  → bắt đầu / gia hạn "quảng bá" một gói tin.
    DELETE {device_id, slot}            → dừng quảng bá.
    GET    ?device_id=...               → các gói tin đang được máy KHÁC quảng bá.
    """
    import re
    import time
    from django.core.cache import cache

    if not _ble_relay_enabled():
        return Response({'error': 'Virtual BLE relay đang tắt.'}, status=status.HTTP_404_NOT_FOUND)

    now = time.time()
    entries = {k: v for k, v in (cache.get(BLE_RELAY_CACHE_KEY) or {}).items() if v['expires'] > now}
    source = request.query_params if request.method == 'GET' else request.data
    device_id = str(source.get('device_id') or '')[:64]
    if not device_id:
        return Response({'error': 'Thiếu device_id.'}, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'GET':
        return Response({'packets': [
            {'hex': v['hex'], 'device_id': v['device_id']}
            for v in entries.values() if v['device_id'] != device_id
        ]})

    slot = str(request.data.get('slot') or 'default')[:16]
    entry_key = f'{device_id}:{slot}'
    if request.method == 'DELETE':
        entries.pop(entry_key, None)
        cache.set(BLE_RELAY_CACHE_KEY, entries, BLE_RELAY_MAX_TTL * 2)
        return Response({'status': 'STOPPED'})

    hex_str = str(request.data.get('hex') or '').upper()
    if not re.fullmatch(r'(?:[0-9A-F]{2}){16,24}', hex_str) or not hex_str.startswith('4750'):
        return Response({'error': 'Gói tin hex không hợp lệ.'}, status=status.HTTP_400_BAD_REQUEST)
    if entry_key not in entries and len(entries) >= BLE_RELAY_MAX_ENTRIES:
        return Response({'error': 'Relay đang quá tải.'}, status=status.HTTP_429_TOO_MANY_REQUESTS)
    try:
        ttl = min(max(float(request.data.get('ttl', 15)), 1), BLE_RELAY_MAX_TTL)
    except (TypeError, ValueError):
        ttl = 15
    entries[entry_key] = {'hex': hex_str, 'device_id': device_id, 'expires': now + ttl}
    cache.set(BLE_RELAY_CACHE_KEY, entries, BLE_RELAY_MAX_TTL * 2)
    return Response({'status': 'ADVERTISING', 'ttl': ttl})
