"""Tải và đọc RSS từ link do admin nhập. Không đụng tới DB nên chạy song song được."""

import ipaddress
import socket
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin, urlsplit

import feedparser
import requests

from .base_crawler import CrawlError, clean_text

MAX_BYTES = 5 * 1024 * 1024
MAX_SECONDS = 20
MAX_ENTRIES = 60        # có báo trả về cả nghìn bài cũ; chỉ xét các bài đầu feed (mới nhất)


def is_web_url(url: str) -> bool:
    try:
        parts = urlsplit(url or '')
        return parts.scheme in ('http', 'https') and bool(parts.hostname)
    except ValueError:
        return False


def _check_public(url: str) -> None:
    """Chỉ cho máy chủ tải trang trên Internet, không cho trỏ vào localhost hay mạng nội bộ."""
    if not is_web_url(url):
        raise CrawlError('Link phải bắt đầu bằng http:// hoặc https://.')
    host = urlsplit(url).hostname
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except (OSError, UnicodeError):
        raise CrawlError(f'Không tìm thấy trang {host}.')
    if any(not ipaddress.ip_address(a.split('%')[0]).is_global for a in addresses):
        raise CrawlError('Link trỏ vào mạng nội bộ nên không được phép.')


def fetch_public(url: str) -> bytes:
    deadline = time.monotonic() + MAX_SECONDS
    try:
        for _ in range(4):
            _check_public(url)
            with requests.get(url, timeout=10, stream=True, allow_redirects=False,
                              headers={'User-Agent': 'GuardianPulse-AI/1.0'}) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers['location'])
                    continue
                if response.status_code != 200:
                    raise CrawlError(f'Trang trả về lỗi {response.status_code}.')
                body = b''
                for chunk in response.iter_content(65536):
                    body += chunk
                    if len(body) > MAX_BYTES or time.monotonic() > deadline:
                        raise CrawlError('Trang quá lớn hoặc phản hồi quá chậm.')
                return body
        raise CrawlError('Link chuyển hướng quá nhiều lần.')
    except requests.RequestException:
        raise CrawlError('Không kết nối được tới trang này.')


def entry_time(entry) -> datetime | None:
    """Giờ đăng của bài; None nếu báo không ghi hoặc ghi sai (ở tương lai)."""
    posted = None
    try:
        if entry.get('published_parsed'):
            posted = datetime(*entry['published_parsed'][:6], tzinfo=timezone.utc)
        else:
            # Tuổi Trẻ: "12/28/2026 7:04:00 PM", giờ Việt Nam, không ghi múi giờ.
            text = ' '.join((entry.get('published') or '').split())
            posted = datetime.strptime(text, '%m/%d/%Y %I:%M:%S %p').replace(tzinfo=timezone(timedelta(hours=7)))
    except ValueError:
        return None
    return posted if posted <= datetime.now(timezone.utc) + timedelta(hours=1) else None


def read_feed(url: str) -> tuple[str, list[dict]]:
    """Trả về (tên feed, các bài mới nhất). Raise CrawlError nếu không đọc được bài nào."""
    feed = feedparser.parse(fetch_public(url))
    entries = [{'title': clean_text(e.get('title')), 'summary': clean_text(e.get('summary')), 'link': e.get('link'),
                'posted_at': entry_time(e)}
               for e in feed.entries[:MAX_ENTRIES] if is_web_url(e.get('link'))]
    if not entries:
        raise CrawlError('Link này không phải RSS, hoặc hiện không có bài nào.')
    return clean_text(feed.feed.get('title')), entries
