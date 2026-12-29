"""Quy tắc báo cáo hiện trường: thời hạn, gộp điểm, tính phiếu và trạng thái."""

from .models import CrowdReport, CrowdReportVote


# ============================================================
# BÁO CÁO HIỆN TRƯỜNG TỪ NGƯỜI DÂN & VOTE XÁC THỰC (T2 + T3 + T4 + S2 + S4 + 6 QUY TẮC)
# ============================================================

VOTE_TTL_HOURS = 12          # Quy tắc 2: Phiếu xác nhận có hiệu lực 12 giờ trong cùng đợt sự cố
PENDING_TTL_HOURS = 3        # Điểm PENDING mới chỉ có 1 người báo, nếu sau 3 giờ không ai vote thêm sẽ tự ẩn (EXPIRED)
VERIFIED_TTL_HOURS = 12      # Điểm đã xác thực có thời hạn 12 giờ kể từ phiếu xác nhận cuối cùng
RECEDING_TTL_HOURS = 4       # Điểm nước đang rút tự hết hạn sau 4 giờ nếu không có báo cáo mới
CLEARED_VISIBLE_MINUTES = 60 # Điểm ĐÃ THÔNG ĐƯỜNG chỉ hiển thị màu xanh trên bản đồ 60 phút rồi tự ẩn
MERGE_ACTIVE_HOURS = 6       # Quy tắc 5: Chỉ gộp báo cáo đang mở trong cùng khung 6 giờ
REOPEN_CLEARED_HOURS = 12    # Quy tắc 3: Mở lại điểm đã thông đường nếu tái ngập trong 12 giờ
MAX_VOTE_CHANGES_PER_WAVE = 2    # Chống spam đổi qua lại: tối đa 2 lần đổi / tài khoản / đợt sự cố
VOTE_CHANGE_COOLDOWN_MINUTES = 5 # Phải đợi 5 phút giữa các lần đổi (trừ 2 phút đầu sửa bấm nhầm)
GRACE_FIX_MINUTES = 2            # 2 phút đầu được phép sửa nếu lỡ bấm nhầm


def _auto_expire_stale_reports():
    """
    Tự động kiểm tra và ẩn/hết hạn các đoạn đường quá thời hạn (TTL) không có ai vote thêm,
    hoặc đã thông đường quá 60 phút.
    """
    from datetime import timedelta
    from django.utils import timezone
    from django.db.models import Q

    now = timezone.now()
    # 1. Điểm đã quá thời hạn expires_at (không có ai vote gia hạn thêm) -> chuyển sang EXPIRED & ẩn
    CrowdReport.objects.filter(
        status__in=['PENDING', 'VERIFIED', 'RECEDING'],
        is_hidden=False,
        expires_at__isnull=False,
        expires_at__lte=now,
    ).update(status='EXPIRED', is_hidden=True)

    # Fallback cho dữ liệu cũ chưa có expires_at
    CrowdReport.objects.filter(
        status='PENDING',
        is_hidden=False,
        expires_at__isnull=True,
        updated_at__lte=now - timedelta(hours=PENDING_TTL_HOURS),
    ).update(status='EXPIRED', is_hidden=True)

    CrowdReport.objects.filter(
        status__in=['VERIFIED', 'RECEDING'],
        is_hidden=False,
        expires_at__isnull=True,
        updated_at__lte=now - timedelta(hours=VERIFIED_TTL_HOURS),
    ).update(status='EXPIRED', is_hidden=True)

    # 2. Điểm CLEARED (Đường đã thông) sau 60 phút tự ẩn khỏi bản đồ để tránh rác giao diện
    cleared_cutoff = now - timedelta(minutes=CLEARED_VISIBLE_MINUTES)
    CrowdReport.objects.filter(
        status='CLEARED',
        is_hidden=False,
    ).filter(
        Q(cleared_at__lte=cleared_cutoff) | Q(cleared_at__isnull=True, updated_at__lte=cleared_cutoff)
    ).update(is_hidden=True)


def _map_report_severity(hazard_type: str, water_level_cm: int) -> str:
    if hazard_type in ('LANDSLIDE', 'POWER_LINE', 'ROAD_BLOCKED') or water_level_cm >= 100:
        return 'CRITICAL'
    if water_level_cm >= 60 or hazard_type == 'FALLEN_TREE':
        return 'HIGH'
    if water_level_cm >= 30:
        return 'MEDIUM'
    return 'LOW'


def _build_voter_identifier(user, request_data, voter_name: str, request=None) -> str:
    """
    Quy tắc 1: Tạo định danh duy nhất cho mỗi người/tài khoản/thiết bị để chống vote trùng,
    nhưng KHÔNG gộp chung những người dân khác nhau để tên mặc định 'Người dân'.
    """
    import hashlib
    if user and getattr(user, 'is_authenticated', False):
        return f"user:{user.id}"
    explicit_id = str(
        request_data.get('voter_id')
        or request_data.get('device_id')
        or request_data.get('phone')
        or ''
    ).strip().lower()
    if explicit_id:
        return f"id:{explicit_id}"
    norm_name = ' '.join((voter_name or '').strip().lower().split())
    default_names = {'', 'người dân', 'nguoi dan', 'người dân địa phương', 'nguoi dan dia phuong', 'ẩn danh'}
    if norm_name and norm_name not in default_names:
        return f"name:{norm_name}"
    if request is not None:
        xff = request.META.get('HTTP_X_FORWARDED_FOR', '')
        ip = xff.split(',')[0].strip() if xff else request.META.get('REMOTE_ADDR', '0.0.0.0')
        ua = request.META.get('HTTP_USER_AGENT', '')[:120]
        fp = hashlib.sha1(f"{ip}|{ua}".encode('utf-8')).hexdigest()[:16]
        return f"anon:{fp}"
    return f"name:{norm_name or 'nguoi_dan'}"


def _resolve_voter_role(user, request_data) -> str:
    """
    Xác định vai trò người vote. Chỉ cấp quyền RESCUER / ADMIN khi user đã đăng nhập
    hoặc request có truyền voter_role hợp lệ từ trang Quản trị / App Cứu hộ.
    """
    if user and getattr(user, 'is_authenticated', False):
        role = getattr(user, 'role', 'CITIZEN')
        if role in ('CITIZEN', 'RESCUER', 'ADMIN'):
            return role
    raw_role = str(request_data.get('voter_role', 'CITIZEN') or 'CITIZEN').upper()
    if raw_role in ('CITIZEN', 'RESCUER', 'ADMIN'):
        return raw_role
    return 'CITIZEN'


def _extract_street_signature(address: str) -> str:
    """
    Quy tắc 5: Trích xuất tên đường/ngõ chính để tránh gộp nhầm 2 đoạn đường khác nhau
    dù cách nhau dưới 150m (ví dụ 2 đường song song hoặc 2 ngõ khác nhau).
    """
    import re
    if not address:
        return ''
    primary = address.split(',')[0].strip().lower()
    primary = re.sub(r'^(số\s+nhà|số|sn)\s*\d+[a-z0-9/\-]*\s*', '', primary)
    primary = re.sub(r'^\d+[a-z]?(\s+|\s*/\s*\d+\s*)', '', primary)
    primary = re.sub(r'\b(đường|phố|đại lộ|tuyến)\b', '', primary)
    primary = ' '.join(primary.split())
    return primary


def _are_addresses_compatible(addr1: str, addr2: str) -> bool:
    """
    Quy tắc 5: Kiểm tra 2 địa chỉ có thuộc cùng đoạn đường hay không.
    """
    sig1 = _extract_street_signature(addr1)
    sig2 = _extract_street_signature(addr2)
    if not sig1 or not sig2:
        return True
    if sig1 in sig2 or sig2 in sig1:
        return True
    return False


def _record_vote_with_dedup(
    report: CrowdReport,
    user,
    voter_identifier: str,
    voter_name: str,
    voter_role: str,
    verdict: str,
    note: str,
    water_level_cm,
    image_file=None,
) -> CrowdReportVote:
    """
    Quy tắc 1: Mỗi tài khoản chỉ tính 1 phiếu hiện hành (is_active_vote=True)
    nhưng vẫn giữ nguyên toàn bộ lịch sử cập nhật trước đó (is_active_vote=False).
    """
    if voter_identifier:
        CrowdReportVote.objects.filter(
            report=report,
            voter_identifier=voter_identifier,
            is_active_vote=True,
        ).update(is_active_vote=False)

    vote_kwargs = dict(
        report=report,
        user=user,
        voter_identifier=voter_identifier,
        voter_name=voter_name,
        voter_role=voter_role,
        verdict=verdict,
        note=note,
        water_level_cm=water_level_cm,
        incident_wave=report.incident_wave,
        is_active_vote=True,
    )
    if image_file:
        vote_kwargs['image'] = image_file

    return CrowdReportVote.objects.create(**vote_kwargs)


def _recalculate_report_state(
    report: CrowdReport,
    latest_verdict: str,
    latest_voter_role: str,
    latest_water_level_cm=None,
    allow_ttl_extend: bool = True,
):
    """
    Tính toán lại trạng thái & thời hạn tự ẩn (expires_at) của CrowdReport dựa trên:
    - Quy tắc 1: Chỉ đếm phiếu hiện hành (is_active_vote=True).
    - Quy tắc 2: Chỉ đếm phiếu trong cùng đợt sự cố (incident_wave) và còn thời hạn hiệu lực (VOTE_TTL_HOURS).
    - Quy tắc 3: Mở lại báo cáo (tăng incident_wave) nếu điểm đã CLEARED/EXPIRED mà có báo ngập trở lại.
    - Quy tắc 4: Phân biệt rõ 'Nước đang rút' (RECEDING) và 'Đường đã thông' (CLEARED), tính theo đa số phiếu và trọng số Cứu hộ/Admin.
    """
    from datetime import timedelta
    from django.utils import timezone

    now = timezone.now()
    ttl_cutoff = now - timedelta(hours=VOTE_TTL_HOURS)

    # Lọc các phiếu hợp lệ của đợt sự cố hiện tại (Quy tắc 1 & 2)
    valid_votes = [
        v for v in report.votes.all()
        if v.is_active_vote and v.incident_wave == report.incident_wave and v.voted_at >= ttl_cutoff
    ]

    danger_votes = [v for v in valid_votes if v.verdict in ('CONFIRM_DANGER', 'WORSENED')]
    receding_votes = [v for v in valid_votes if v.verdict == 'RECEDING']
    cleared_votes = [v for v in valid_votes if v.verdict == 'CLEARED']
    false_votes = [v for v in valid_votes if v.verdict == 'FALSE_REPORT']

    danger_count = len(danger_votes)
    receding_count = len(receding_votes)
    cleared_count = len(cleared_votes)
    false_count = len(false_votes)

    has_trusted_danger = any(v.voter_role in ('RESCUER', 'ADMIN') for v in danger_votes)
    is_trusted = latest_voter_role in ('RESCUER', 'ADMIN')

    # Cập nhật mức nước theo phản hồi mới nhất (nhưng không cho 1 phiếu dân lẻ làm mất mức ngập đã xác thực cao)
    if latest_water_level_cm is not None:
        if latest_verdict in ('CONFIRM_DANGER', 'WORSENED'):
            report.water_level_cm = max(report.water_level_cm, latest_water_level_cm)
            report.severity = _map_report_severity(report.hazard_type, report.water_level_cm)
        elif latest_verdict == 'RECEDING' and (is_trusted or receding_count >= danger_count or danger_count <= 1):
            report.water_level_cm = latest_water_level_cm
            report.severity = _map_report_severity(report.hazard_type, report.water_level_cm)

    report.report_count = max(1, danger_count + receding_count)

    # 1. Nếu Admin / Cứu hộ ra quyết định trực tiếp -> Ưu tiên hiệu lực ngay
    if is_trusted:
        if latest_verdict == 'FALSE_REPORT':
            report.status = 'REJECTED'
            report.is_verified = False
            report.is_hidden = True
            return
        if latest_verdict == 'CLEARED':
            report.status = 'CLEARED'
            report.cleared_at = now
            report.water_level_cm = 0
            report.is_hidden = False
            report.expires_at = now + timedelta(minutes=CLEARED_VISIBLE_MINUTES)
            return
        if latest_verdict == 'RECEDING':
            report.status = 'RECEDING'
            report.is_verified = True
            report.cleared_at = None
            report.is_hidden = False
            report.expires_at = now + timedelta(hours=RECEDING_TTL_HOURS)
            return
        if latest_verdict in ('CONFIRM_DANGER', 'WORSENED'):
            report.status = 'VERIFIED'
            report.is_verified = True
            report.cleared_at = None
            report.is_hidden = False
            report.expires_at = now + timedelta(hours=VERIFIED_TTL_HOURS)
            return

    # 2. Tính theo đa số phiếu cộng đồng (tránh 1 phiếu lẻ ghi đè hàng loạt phiếu xác nhận đang ngập)
    if false_count >= 3 and (false_count - danger_count >= 2) and not has_trusted_danger:
        report.status = 'REJECTED'
        report.is_verified = False
        report.is_hidden = True
    elif cleared_count >= 2 and cleared_count >= danger_count:
        report.status = 'CLEARED'
        report.cleared_at = now
        report.water_level_cm = 0
        report.is_hidden = False
        report.expires_at = now + timedelta(minutes=CLEARED_VISIBLE_MINUTES)
    elif (receding_count + cleared_count) >= max(1, danger_count) and (receding_count >= 1 or cleared_count == 1):
        # Chuyển sang Nước đang rút khi số phiếu báo rút/thông tương đương hoặc nhiều hơn phiếu báo ngập
        report.status = 'RECEDING'
        report.cleared_at = None
        report.is_hidden = False
        if allow_ttl_extend or not report.expires_at:
            report.expires_at = now + timedelta(hours=RECEDING_TTL_HOURS)
    elif danger_count >= 2 or has_trusted_danger:
        report.is_verified = True
        report.status = 'VERIFIED'
        report.cleared_at = None
        report.is_hidden = False
        if allow_ttl_extend or not report.expires_at:
            report.expires_at = now + timedelta(hours=VERIFIED_TTL_HOURS)
    else:
        report.status = 'PENDING'
        report.is_verified = False
        report.cleared_at = None
        report.is_hidden = False
        if allow_ttl_extend or not report.expires_at:
            report.expires_at = now + timedelta(hours=PENDING_TTL_HOURS)
