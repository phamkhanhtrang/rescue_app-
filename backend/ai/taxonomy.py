"""
ai/taxonomy.py
==============
Bảng quy đổi chuẩn giữa:
  1. Loại khẩn cấp người dân chọn khi gửi SOS (RESCUE, MEDICAL, FOOD/SUPPLY, OTHER)
  2. Nhãn đầu ra của Model A (RESCUE, EVACUATION, MEDICAL, SUPPLY)
  3. Chuyên môn đội cứu hộ (SEARCH_RESCUE, MEDICAL, LOGISTICS, COMMAND)

3 nhóm nhu cầu chuẩn (Canonical Needs):
  - RESCUE:  Cứu hộ / Sơ tán (gộp RESCUE, EVACUATION, FIRE cũ)
  - MEDICAL: Y tế / Cấp cứu
  - SUPPLY:  Lương thực / Tiếp tế (gộp FOOD, SUPPLY)
"""

CANONICAL_NEEDS = ('RESCUE', 'MEDICAL', 'SUPPLY')

NEED_KEYWORDS = {
    'RESCUE': (
        'rescue', 'evacuation', 'fire',
        'cứu người', 'cứu hộ', 'cứu nạn', 'mắc kẹt', 'sơ tán', 'di dời', 'di tản',
        'lũ', 'lụt', 'ngập', 'sạt lở', 'mất tích', 'chìm', 'bão', 'hỏa hoạn', 'cháy',
    ),
    'MEDICAL': (
        'medical', 'y tế', 'cấp cứu', 'thương', 'bệnh', 'nạn nhân',
    ),
    'SUPPLY': (
        'supply', 'food', 'logistics',
        'thực phẩm', 'nhu yếu phẩm', 'lương thực', 'tiếp tế', 'nước uống', 'hậu cần',
    ),
}

# Điểm khớp giữa chuyên môn đội cứu hộ và nhu cầu chuẩn
SPECIALTY_NEED_SCORES = {
    'SEARCH_RESCUE': {'RESCUE': 1.0, 'MEDICAL': 0.4, 'SUPPLY': 0.4},
    'MEDICAL':       {'MEDICAL': 1.0, 'RESCUE': 0.5, 'SUPPLY': 0.3},
    'LOGISTICS':     {'SUPPLY': 1.0, 'RESCUE': 0.7, 'MEDICAL': 0.3},
    'COMMAND':       {'RESCUE': 0.75, 'MEDICAL': 0.75, 'SUPPLY': 0.75},
}


def normalize_need(value: str):
    """Quy đổi một loại khẩn cấp / nhãn Model A / chuỗi mô tả về nhóm chuẩn (RESCUE | MEDICAL | SUPPLY | None)."""
    raw = (value or '').strip().casefold()
    if not raw or raw in ('other', 'ble', 'khác', 'chưa xác định'):
        return None
    for canonical, keywords in NEED_KEYWORDS.items():
        if raw == canonical.casefold() or any(kw in raw for kw in keywords):
            return canonical
    return None


def model_needs_to_canonical(needs: list) -> list:
    """Quy đổi danh sách nhãn của Model A (RESCUE, EVACUATION, MEDICAL, SUPPLY) về nhóm chuẩn, bỏ trùng."""
    result = []
    for item in needs or []:
        canon = normalize_need(item)
        if canon and canon not in result:
            result.append(canon)
    return result


def score_specialty_for_needs(specialty: str, canonical_needs: list) -> float:
    """
    Tính điểm phù hợp [0, 1] của chuyên môn đội cứu hộ với tập nhu cầu chuẩn của Zone.
    Lấy mức khớp cao nhất trong các nhu cầu hiện hữu của Zone.
    """
    if not specialty:
        return 0.3
    table = SPECIALTY_NEED_SCORES.get(specialty)
    if not table:
        return 0.4
    if not canonical_needs:
        return 0.7 if specialty == 'COMMAND' else 0.5
    return max(table.get(need, 0.4) for need in canonical_needs)
