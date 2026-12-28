"""
ai/crawlers/base_crawler.py
===========================
Abstract base class cho tất cả các crawler.
"""

import hashlib
import html
import re
import unicodedata
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional


class CrawlError(Exception):
    """Không quét được gì; nội dung lỗi viết cho admin đọc trên web."""


def clean_text(text: str) -> str:
    """Bỏ thẻ HTML và giải mã ký tự (có báo mã hóa hai lần: B&amp;atilde;o → Bão)."""
    text = html.unescape(html.unescape(text or ''))
    text = re.sub(r'<[^>]+>', ' ', text)
    return ' '.join(unicodedata.normalize('NFC', text).split())


@dataclass
class CrawledItem:
    """
    Kết quả chuẩn hóa sau khi crawl từ bất kỳ nguồn nào.
    Tất cả crawler phải trả về danh sách CrawledItem.
    """
    source_platform: str          # 'VNEXPRESS', 'TUOITRE', 'GDACS', ...
    source_url:      str          # URL gốc duy nhất
    raw_title:       str          # Tiêu đề bài viết
    raw_content:     str          # Nội dung tóm tắt / mô tả
    posted_at:       Optional[datetime] = None   # Giờ đăng ở nguồn; None = không rõ
    content_hash:    str = field(init=False)  # Tự tính sau khi khởi tạo

    def __post_init__(self):
        text = f"{self.raw_title} {self.raw_content}".lower().strip()
        self.content_hash = hashlib.md5(text.encode('utf-8')).hexdigest()


class BaseCrawler(ABC):
    """
    Abstract crawler. Mọi crawler cụ thể phải kế thừa class này
    và implement phương thức `fetch()`.
    """

    DISASTER_KEYWORDS = [
        # Tiếng Việt
        'lũ', 'lụt', 'ngập', 'bão', 'sạt lở', 'sạt', 'hạn hán',
        'động đất', 'sóng thần', 'cứu hộ', 'cứu nạn', 'sos', 'khẩn cấp',
        'thiên tai', 'mưa lớn', 'nước dâng', 'vỡ đê', 'triều cường',
        'lốc xoáy', 'gió mạnh', 'hỏa hoạn', 'cháy rừng',
        # Tiếng Anh (từ GDACS)
        'flood', 'cyclone', 'earthquake', 'tsunami', 'hurricane',
        'landslide', 'storm', 'disaster', 'emergency', 'alert',
    ]

    # Cụm từ chứa từ khóa nhưng không nói về thiên tai.
    NOT_DISASTER_PHRASES = ['bão giá', 'bão sale', 'bão mạng', 'bão lòng', 'lũ lượt']

    _KEYWORD_RE = re.compile(r'(?<!\w)(?:' + '|'.join(map(re.escape, DISASTER_KEYWORDS)) + r')(?!\w)')
    _EXCLUDE_RE = re.compile(r'(?<!\w)(?:' + '|'.join(map(re.escape, NOT_DISASTER_PHRASES)) + r')(?!\w)')

    @abstractmethod
    def fetch(self) -> list[CrawledItem]:
        """Crawl và trả về danh sách CrawledItem."""
        ...

    def is_disaster_related(self, text: str) -> bool:
        """Kiểm tra bài viết có liên quan đến thiên tai không."""
        # Khớp trọn từ: "lũ" không được khớp với "thung lũng" hay "lũy kế".
        text = self._EXCLUDE_RE.sub(' ', clean_text(text).lower())
        return bool(self._KEYWORD_RE.search(text))
