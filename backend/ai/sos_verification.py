"""
ai/sos_verification.py
======================
Chấm điểm tin cậy & xác minh SOS bán tự động.

Kết hợp:
  1. Kiểm tra dữ liệu bậy/spam/test rõ ràng (cờ loại: FAKE_PHONE, IMPLAUSIBLE_LOCATION, TEST_NOTE, BURST).
  2. Kết quả Model A/B đọc ghi chú (`ai_analysis` từ `sos_note_analysis.py`).
  3. Tín hiệu thiết bị, lịch sử, SOS độc lập lân cận, CrowdReport VERIFIED và tin thiên tai.

Phân 3 nhóm (`trust_tier`):
  - AUTO_REJECTED: Có ít nhất 1 cờ loại rõ ràng → tự động loại (INCORRECT/CANCELLED) + báo người dùng.
  - AUTO_VERIFIED: Điểm > 75 và không có cờ loại → tự động VERIFIED + báo người dùng.
  - NEED_REVIEW:   50–75 điểm (hoặc < 50 không có cờ loại) → đẩy hàng chờ Admin xét thủ công.
"""

import logging
import re
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

AUTO_VERIFY_THRESHOLD = 75
BASE_SCORE = 50
REJECT_FLAG_CODES = {'TEST_NOTE', 'FAKE_PHONE', 'BURST', 'IMPLAUSIBLE_LOCATION', 'GIBBERISH_NOTE'}

# SĐT giả phổ biến: lặp 1 chữ số hoặc chuỗi tăng/giảm dần.
REPEATED_DIGIT_RE = re.compile(r'^0(\d)\1{8}$')
SEQUENTIAL_PHONES = {'0123456789', '0987654321', '0123456780', '0000000000'}


def _is_gibberish_note(text: str) -> bool:
    """Phát hiện ghi chú gõ bừa vô nghĩa (chỉ toàn số/ký tự lặp hoặc chuỗi dài không dấu cách)."""
    cleaned = (text or '').strip()
    if not cleaned:
        return False
    # Chỉ toàn số hoặc ký tự không phải chữ cái
    letters = re.findall(r'[a-zA-ZÀ-ỹ]', cleaned)
    if len(letters) < 4:
        return True
    # Một từ đơn lẻ dài bất thường (> 14 ký tự liên tiếp không có khoảng trắng)
    words = cleaned.split()
    if any(len(w) > 14 for w in words):
        return True
    # Quá ít nguyên âm trong phần chữ cái (vd gõ phím loạn xạ 'sjsjdjdj')
    vowels = re.findall(r'[aeiouyAEIOUYàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ]', cleaned)
    if len(letters) >= 8 and (len(vowels) / len(letters)) < 0.15:
        return True
    return False


def _clamp(value: int, low: int = 0, high: int = 100) -> int:
    return max(low, min(high, int(value)))


def _is_fake_phone(phone: str) -> bool:
    digits = re.sub(r'\D', '', phone or '')
    if not digits:
        return False
    if digits in SEQUENTIAL_PHONES or REPEATED_DIGIT_RE.match(digits):
        return True
    # Toàn bộ 10 số giống nhau hoặc chỉ có 1-2 chữ số khác nhau (vd 0900000000).
    if len(digits) >= 9 and len(set(digits)) <= 2:
        return True
    return False


def _is_implausible_location(lat: float, lng: float) -> bool:
    # Tọa độ mặc định (0, 0) hoặc gần xích đạo
    if abs(lat) < 0.1 and abs(lng) < 0.1:
        return True
    # Bao trọn lãnh thổ Việt Nam (đất liền + quần đảo): lat [7.5, 24.0], lng [101.5, 116.0]
    if not (7.5 <= lat <= 24.0 and 101.5 <= lng <= 116.0):
        return True
    return False


def _collect_signals(sos):
    """Thu thập lý do cộng điểm, cờ loại/trừ điểm và danh sách cảnh báo cho Admin."""
    from ai.clustering import haversine_m
    from ai.sos_note_analysis import NOT_REAL_PATTERN, extract_note_text, needs_of_type
    from rescue_operations.models import CrowdReport, SOSSignal

    reasons = []
    flags = []
    warnings = []

    def add_reason(code: str, points: int, text: str):
        reasons.append({'code': code, 'points': points, 'text': text})

    def add_flag(code: str, points: int, text: str):
        flags.append({'code': code, 'points': points, 'text': text})

    now = timezone.now()
    has_location = sos.location_lat is not None and sos.location_lng is not None
    lat = float(sos.location_lat) if has_location else None
    lng = float(sos.location_lng) if has_location else None
    ai = sos.ai_analysis or {}

    # ── 1. Kiểm tra dữ liệu bậy / cờ đỏ ────────────────────────────────────
    if not has_location:
        warnings.append('Phao Bluetooth chưa bắt được GPS nên chưa rõ vị trí.')
    elif _is_implausible_location(lat, lng):
        add_flag('IMPLAUSIBLE_LOCATION', -40, 'Tọa độ nằm ngoài lãnh thổ Việt Nam hoặc là tọa độ mặc định.')

    if _is_fake_phone(sos.contact_phone):
        add_flag('FAKE_PHONE', -40, 'Số điện thoại liên hệ có dấu hiệu giả mạo hoặc lặp ký tự bất thường.')

    note_clean = extract_note_text(sos.note or '')
    ai_flags = set(ai.get('flags') or [])
    if 'NEEDS_CHECK' in ai_flags or (note_clean and NOT_REAL_PATTERN.search(note_clean)):
        add_flag('TEST_NOTE', -40, 'Nội dung ghi chú có dấu hiệu thử nghiệm hoặc bấm nhầm.')
    elif note_clean and _is_gibberish_note(note_clean):
        add_flag('GIBBERISH_NOTE', -40, 'Nội dung ghi chú không rõ nghĩa (ký tự gõ bừa hoặc thiếu nội dung thực tế).')

    # Spam gửi nhiều nơi khác nhau trong 1 giờ
    burst_q = Q()
    if sos.citizen_id:
        burst_q |= Q(citizen_id=sos.citizen_id)
    if sos.contact_phone:
        burst_q |= Q(contact_phone=sos.contact_phone)
    if burst_q and has_location:
        recent_open = list(
            SOSSignal.objects.filter(
                burst_q,
                sent_at__gte=now - timedelta(hours=1),
                status__in=['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'],
                location_lat__isnull=False, location_lng__isnull=False,
            ).exclude(pk=sos.pk).values('location_lat', 'location_lng')[:10]
        )
        far_count = sum(
            1 for r in recent_open
            if haversine_m(lat, lng, float(r['location_lat']), float(r['location_lng'])) > 5000
        )
        if far_count >= 2:
            add_flag('BURST', -40, f'Cùng tài khoản/SĐT gửi nhiều SOS cách nhau >5km trong 1 giờ ({far_count + 1} yêu cầu).')

    # Lịch sử từng báo giả
    history_q = Q()
    if sos.citizen_id:
        history_q |= Q(citizen_id=sos.citizen_id)
    if sos.contact_phone:
        history_q |= Q(contact_phone=sos.contact_phone)
    if history_q:
        prior_incorrect = SOSSignal.objects.filter(
            history_q, verification_status='INCORRECT'
        ).exclude(pk=sos.pk).count()
        if prior_incorrect > 0:
            add_flag('PRIOR_INCORRECT', -15, f'Tài khoản/SĐT từng có {prior_incorrect} SOS bị xác nhận không chính xác.')

        prior_verified = SOSSignal.objects.filter(
            history_q, verification_status='VERIFIED', verification_method__in=['ADMIN', 'RESCUER']
        ).exclude(pk=sos.pk).exists()
        if prior_verified:
            add_reason('GOOD_HISTORY', 5, 'Tài khoản/SĐT từng có SOS được xác minh thật trước đây.')

    # ── 2. Tín hiệu từ thông tin điền & thiết bị ───────────────────────────
    if sos.location_source == 'GPS':
        add_reason('GPS_LOCATION', 5, 'Vị trí được lấy trực tiếp từ GPS thiết bị.')

    if sos.images.exists():
        add_reason('HAS_PHOTO', 10, 'Có đính kèm ảnh hiện trường.')

    if sos.citizen_id and getattr(sos.citizen, 'phone', ''):
        add_reason('KNOWN_ACCOUNT', 5, 'Gửi từ tài khoản đã đăng ký số điện thoại.')

    if sos.location_source == 'BLE_OFFLINE':
        carriers = (sos.supplies_needed or {}).get('carrier_devices') or []
        if isinstance(carriers, list) and len(carriers) >= 2:
            add_reason('BLE_MULTI_RELAY', 5, f'Gói tin BLE được {len(carriers)} thiết bị chuyển tiếp.')

    # ── 3. Tín hiệu từ Model A/B đọc ghi chú ───────────────────────────────
    if 'TYPE_MISMATCH' in ai_flags:
        warnings.append('Loại khẩn cấp đã chọn khác với nhu cầu Model A đọc từ ghi chú.')
    if 'PEOPLE_COUNT_MISMATCH' in ai_flags:
        warnings.append('Số người đã điền khác với số người Model B trích xuất trong ghi chú.')

    if ai.get('status') == 'ok' and ai.get('is_request'):
        from ai.taxonomy import model_needs_to_canonical
        req_score = float(ai.get('request_score') or 0.0)
        has_mismatch = 'TYPE_MISMATCH' in ai_flags or 'PEOPLE_COUNT_MISMATCH' in ai_flags
        chosen_needs = needs_of_type(sos.emergency_type)
        predicted_needs = model_needs_to_canonical(ai.get('needs') or [])
        type_matches = (not chosen_needs) or any(n in predicted_needs for n in chosen_needs)
        if req_score >= 0.7 and not has_mismatch and 'NEEDS_CHECK' not in ai_flags and type_matches:
            add_reason('NOTE_CONSISTENT', 10, 'Model A xác nhận ghi chú là lời cầu cứu và khớp với thông tin đã điền.')

    # ── 4. Đối chiếu xung quanh (SOS lân cận, CrowdReport, Thiên tai) ──────
    if not has_location:
        return reasons, flags, warnings
    # 500m ~ 0.005 độ
    deg_500 = 0.0055
    nearby_sos = SOSSignal.objects.filter(
        sent_at__gte=now - timedelta(hours=2),
        location_lat__gte=lat - deg_500,
        location_lat__lte=lat + deg_500,
        location_lng__gte=lng - deg_500,
        location_lng__lte=lng + deg_500,
    ).exclude(pk=sos.pk).exclude(verification_status='INCORRECT').only(
        'id', 'citizen_id', 'contact_phone', 'request_key', 'location_lat', 'location_lng'
    )[:50]

    independent_keys = set()
    for other in nearby_sos:
        if sos.citizen_id and other.citizen_id == sos.citizen_id:
            continue
        if sos.contact_phone and other.contact_phone == sos.contact_phone:
            continue
        if haversine_m(lat, lng, float(other.location_lat), float(other.location_lng)) <= 500:
            identity = f'u:{other.citizen_id}' if other.citizen_id else f'p:{other.contact_phone or other.pk}'
            independent_keys.add(identity)

    if len(independent_keys) >= 2:
        add_reason('CORROBORATED_2', 25, f'Có {len(independent_keys)} SOS độc lập khác trong bán kính 500m (2 giờ qua).')
    elif len(independent_keys) == 1:
        add_reason('CORROBORATED_1', 15, 'Có 1 SOS độc lập khác trong bán kính 500m (2 giờ qua).')

    # CrowdReport đã xác minh trong 1km
    deg_1km = 0.011
    verified_reports = CrowdReport.objects.filter(
        status='VERIFIED',
        is_hidden=False,
        location_lat__gte=lat - deg_1km,
        location_lat__lte=lat + deg_1km,
        location_lng__gte=lng - deg_1km,
        location_lng__lte=lng + deg_1km,
    ).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now)).only('location_lat', 'location_lng')[:20]

    if any(haversine_m(lat, lng, float(r.location_lat), float(r.location_lng)) <= 1000 for r in verified_reports):
        add_reason('CROWD_CONFIRMED', 15, 'Có báo cáo hiện trường đã xác minh trong bán kính 1km.')

    # Tin thiên tai đang hoạt động (24h qua, nếu có tọa độ trong 50km hoặc cảnh báo khẩn cấp)
    if _has_active_disaster_near(lat, lng, now):
        add_reason('ACTIVE_DISASTER', 10, 'Khu vực đang có cảnh báo/tin thiên tai hoạt động trong 24 giờ qua.')

    return reasons, flags, warnings


def _has_active_disaster_near(lat: float, lng: float, now) -> bool:
    try:
        from ai.clustering import haversine_m
        from ai.models import CrawledArticle

        deg_50km = 0.5
        articles = CrawledArticle.objects.filter(
            status='APPROVED',
            created_at__gte=now - timedelta(hours=24),
            location_lat__isnull=False,
            location_lng__isnull=False,
            location_lat__gte=lat - deg_50km,
            location_lat__lte=lat + deg_50km,
            location_lng__gte=lng - deg_50km,
            location_lng__lte=lng + deg_50km,
        ).only('location_lat', 'location_lng')[:20]
        return any(
            haversine_m(lat, lng, float(a.location_lat), float(a.location_lng)) <= 50000
            for a in articles
        )
    except Exception:
        return False


def _pick_tier(score: int, flags: list) -> str:
    flag_codes = {f['code'] for f in flags}
    if flag_codes & REJECT_FLAG_CODES or score < 50:
        return 'AUTO_REJECTED'
    if score > AUTO_VERIFY_THRESHOLD:
        return 'AUTO_VERIFIED'
    return 'NEED_REVIEW'


def _notify_citizen_verification(sos, tier: str, summary_reason: str):
    """Gửi thông báo tới công dân có tài khoản khi SOS được tự động duyệt hoặc bị tự động loại."""
    if not sos.citizen_id:
        return
    try:
        from communications.models import Alert

        if tier == 'AUTO_VERIFIED':
            Alert.objects.create(
                recipient_user_id=sos.citizen_id,
                audience='CITIZEN',
                source='SYSTEM',
                category='system',
                severity='LOW',
                message_type='BROADCAST',
                title='Yêu cầu SOS đã được xác minh',
                description=(
                    f'Yêu cầu SOS ngày {sos.sent_at.strftime("%d/%m %H:%M")} của bạn đã được hệ thống xác minh '
                    'và đang trong quá trình điều phối cứu hộ.'
                ),
            )
        elif tier == 'NEED_REVIEW':
            Alert.objects.create(
                recipient_user_id=sos.citizen_id,
                audience='CITIZEN',
                source='SYSTEM',
                category='system',
                severity='WARNING',
                message_type='BROADCAST',
                title='Yêu cầu SOS đang chờ kiểm tra xác minh',
                description=(
                    f'Yêu cầu SOS ngày {sos.sent_at.strftime("%d/%m %H:%M")} của bạn cần được kiểm tra thêm '
                    f'({summary_reason}). Vui lòng bổ sung thông tin rõ ràng hơn nếu cần hỗ trợ gấp.'
                ),
            )
        elif tier == 'AUTO_REJECTED':
            Alert.objects.create(
                recipient_user_id=sos.citizen_id,
                audience='CITIZEN',
                source='SYSTEM',
                category='system',
                severity='WARNING',
                message_type='BROADCAST',
                title='Yêu cầu SOS không được chấp nhận tự động',
                description=(
                    f'Yêu cầu SOS ngày {sos.sent_at.strftime("%d/%m %H:%M")} đã bị từ chối tự động. '
                    f'Lý do: {summary_reason} Nếu đây là tình huống khẩn cấp thật, vui lòng kiểm tra lại thông tin và gửi lại SOS.'
                ),
            )
    except Exception:
        logger.warning('[SOS Verification] Không gửi được Alert cho citizen %s', sos.citizen_id)


def evaluate_sos(sos_id, neighbors: bool = True) -> dict:
    """
    Chấm điểm tin cậy và áp dụng kết quả xác minh bán tự động cho một SOS.
    Idempotent: chạy lại nhiều lần với cùng dữ liệu không sinh SOSEvent trùng.
    """
    from ai.clustering import haversine_m
    from rescue_operations.flow import OPEN, event, recount
    from rescue_operations.models import SOSSignal

    sos = SOSSignal.objects.select_related('citizen').prefetch_related('images').filter(pk=sos_id).first()
    if sos is None or sos.signal_type != 'SOS':
        return {}

    # Không tự đánh giá lại SOS nhập từ AI_CRAWL
    if sos.location_source == 'AI_CRAWL':
        return {}

    reasons, flags, warnings = _collect_signals(sos)
    raw_score = BASE_SCORE + sum(r['points'] for r in reasons) + sum(f['points'] for f in flags)
    score = _clamp(raw_score)
    tier = _pick_tier(score, flags)

    auto_enabled = getattr(settings, 'SOS_AUTO_VERIFY_ENABLED', True)
    now_iso = timezone.now().isoformat()

    verification_payload = {
        'version': 1,
        'score': score,
        'tier': tier,
        'reasons': reasons,
        'flags': flags,
        'warnings': warnings,
        'computed_at': now_iso,
    }

    old_zone_id = None
    notify_tier = None
    notify_reason = ''

    with transaction.atomic():
        locked = SOSSignal.objects.select_for_update().get(pk=sos_id)
        ai_data = dict(locked.ai_analysis or {})
        ai_data['verification'] = verification_payload

        prev_status = locked.verification_status
        prev_tier = locked.trust_tier

        locked.trust_score = score
        locked.trust_tier = tier
        locked.ai_analysis = ai_data

        # Tôn trọng tuyệt đối quyết định của con người (ADMIN / RESCUER)
        if locked.verification_method not in ('ADMIN', 'RESCUER') and auto_enabled:
            if tier == 'AUTO_VERIFIED':
                locked.verification_status = 'VERIFIED'
                locked.verification_method = 'AUTO'
                if prev_status != 'VERIFIED' or prev_tier != 'AUTO_VERIFIED':
                    event(
                        locked,
                        'AUTO_VERIFIED',
                        'Hệ thống đã tự động xác minh yêu cầu SOS.',
                    )
                    notify_tier = 'AUTO_VERIFIED'

            elif tier == 'AUTO_REJECTED':
                reject_items = [f['text'] for f in flags if f['code'] in REJECT_FLAG_CODES] or [f['text'] for f in flags]
                reject_reasons = '; '.join(reject_items) or 'Thông tin chưa đủ độ tin cậy để xác minh.'
                is_test_only = bool(flags) and all(f['code'] == 'TEST_NOTE' for f in flags if f['code'] in REJECT_FLAG_CODES) and any(f['code'] == 'TEST_NOTE' for f in flags)
                locked.verification_status = 'INCORRECT'
                locked.verification_method = 'AUTO'
                if locked.status in OPEN:
                    locked.status = 'CANCELLED'
                old_zone_id = locked.zone_id
                locked.zone = None
                locked.assigned_mission = None
                if prev_status != 'INCORRECT' or prev_tier != 'AUTO_REJECTED':
                    kind = 'AUTO_CANCELLED' if is_test_only else 'AUTO_REJECTED'
                    event(
                        locked,
                        kind,
                        f'Yêu cầu SOS không được chấp nhận tự động. Lý do: {reject_reasons}',
                    )
                    notify_tier = 'AUTO_REJECTED'
                    notify_reason = reject_reasons

            else:  # NEED_REVIEW
                has_soft_flag = bool(flags or warnings) or score < 50
                target_status = 'CHECKING' if has_soft_flag else 'UNVERIFIED'
                locked.verification_status = target_status
                locked.verification_method = 'AUTO' if target_status == 'CHECKING' else ''
                if target_status == 'CHECKING' and (prev_status != 'CHECKING' or prev_tier != 'NEED_REVIEW'):
                    detail_msg = '; '.join([f['text'] for f in flags] + warnings) or 'Thông tin chưa đủ độ tin cậy, cần kiểm tra thêm.'
                    event(
                        locked,
                        'AUTO_FLAGGED',
                        f'Yêu cầu đang được quản trị viên kiểm tra xác minh thêm. {detail_msg}'.strip(),
                    )
                    notify_tier = 'NEED_REVIEW'
                    notify_reason = detail_msg

        locked.save()

    if old_zone_id:
        recount(old_zone_id)

    if notify_tier:
        _notify_citizen_verification(sos, notify_tier, notify_reason)

    # Chấm lại hàng xóm (1 tầng) chỉ khi SOS mới có GPS chuẩn và không bị loại
    if neighbors and sos.location_source == 'GPS' and sos.location_lat is not None and tier != 'AUTO_REJECTED':
        rescore_around(float(sos.location_lat), float(sos.location_lng), radius_m=500, exclude_id=sos.pk)

    return verification_payload


def rescore_around(lat: float, lng: float, radius_m: int = 1000, exclude_id=None) -> int:
    """Chấm lại tối đa 50 SOS đang mở xung quanh tọa độ (không kích hoạt lan truyền tiếp)."""
    from ai.clustering import haversine_m
    from rescue_operations.models import SOSSignal

    deg = (radius_m / 111000.0) * 1.2
    qs = SOSSignal.objects.filter(
        signal_type='SOS',
        status__in=['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'],
        sent_at__gte=timezone.now() - timedelta(hours=6),
        location_lat__gte=lat - deg,
        location_lat__lte=lat + deg,
        location_lng__gte=lng - deg,
        location_lng__lte=lng + deg,
    )
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)

    count = 0
    for other in qs.only('id', 'location_lat', 'location_lng')[:100]:
        if haversine_m(lat, lng, float(other.location_lat), float(other.location_lng)) <= radius_m:
            evaluate_sos(other.pk, neighbors=False)
            count += 1
            if count >= 50:
                break
    return count
