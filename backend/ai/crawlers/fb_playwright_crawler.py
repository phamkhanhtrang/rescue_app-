"""
ai/crawlers/fb_playwright_crawler.py
=====================================
Crawler thu thập bài viết từ Facebook Group bằng Playwright.

KHÔNG dùng Graph API → lấy được bài của TẤT CẢ thành viên.

Yêu cầu cấu hình (trong .env hoặc settings.py):
    FB_EMAIL        = "your_email@gmail.com"
    FB_PASSWORD     = "your_password"
    FB_GROUP_IDS    = ["2408015609610931"]

Cách hoạt động:
    1. Khởi động Chromium ở chế độ headless (hoặc headed để debug).
    2. Tự động đăng nhập Facebook bằng tài khoản cấu hình.
    3. Mở từng group URL, scroll feed để load thêm bài.
    4. Parse TẤT CẢ bài viết có text từ DOM (không lọc từ khóa).
    5. Trả về CrawledItem → PhoBERT phân loại SOS/SPAM/INFO...

Lưu ý:
    - Facebook có thể yêu cầu OTP/2FA → lần đầu chạy nên bật headed=True.
    - Cookie session được lưu vào file JSON để tái sử dụng (tránh login lại).
    - Sử dụng playwright-stealth để bypass bot-detection.
    - Tuân thủ robots.txt và điều khoản sử dụng của Facebook.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from .base_crawler import BaseCrawler, CrawledItem, CrawlError

logger = logging.getLogger(__name__)

# ─── Paths ────────────────────────────────────────────────────────────────────
# Phiên đăng nhập thật: phải nằm trong .gitignore, không bao giờ commit.
COOKIE_FILE = Path(__file__).resolve().parents[2] / ".fb_session.json"

# ─── Keywords (giữ nguyên từ fb_crawler.py) ──────────────────────────────────
MANDATORY_KEYWORDS = [
    'sos', 'cứu', 'giúp với', 'cứu với', 'cấp cứu', 'khẩn cấp',
    'mắc kẹt', 'kẹt', 'ngập', 'chìm', 'sập', 'bị kẹt',
    'cứu hộ', 'cứu nạn', 'xin cứu', 'ai cứu', 'cứu giúp',
    'nước dâng', 'nước lên', 'bị trôi', 'lũ cuốn',
    'cần giúp', 'đang chìm', 'không ra được',
]

ADDRESS_PATTERNS = [
    r'(?:địa chỉ|ở tại|đang ở|tại nhà số)\s*:?\s*(.{10,80}?)(?:\.|,|\n|$)',
    r'số\s+\d+[\s,]*(?:đường|ngõ|hẻm|kiệt|phố)\s+[\w\s]+',
    r'(?:phường|xã|thôn|ấp)\s+[\w\s]+[,\s]+(?:quận|huyện|tp)\s+[\w\s]+',
]
PEOPLE_PATTERNS = [
    r'(\d+)\s*(?:người|hộ dân|gia đình|thành viên|nhân khẩu)',
    r'(?:cả nhà|gia đình)\s*(?:có)?\s*(\d+)',
    r'(?:khoảng|gần)\s*(\d+)\s*người',
]
PHONE_PATTERNS = [
    r'(?:sdt|số dt|điện thoại|liên hệ|gọi|tel)\s*:?\s*(0\d{9,10})',
    r'\b(0[35789]\d{8})\b',
    r'\b(0[3-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4})\b',
]


# ─── CSS Selectors (cập nhật khi Facebook thay đổi DOM) ─────────────────────
class FBSelectors:
    """
    Tập trung selector Facebook để dễ bảo trì.
    Facebook hay thay class → chỉnh sửa tại đây.
    """
    # Login form
    EMAIL_INPUT    = '#email'
    PASSWORD_INPUT = '#pass'
    LOGIN_BTN      = '[name="login"]'

    # Giao diện khi ĐÃ đăng nhập: mỗi bài là một ô đánh số trong feed. Bài cuộn qua bị gỡ
    # khỏi trang, nên phải tìm lại theo số thứ tự chứ không theo vị trí nth().
    MEMBER_POSTS = '[role="feed"] [aria-posinset]:has([data-ad-rendering-role="story_message"])'

    # Giao diện khách. Feed post containers — thứ tự ưu tiên từ cụ thể → tổng quát
    POST_CONTAINERS = [
        '[data-pagelet^="GroupFeed"] [role="article"]',
        '[role="feed"] [role="article"]',
        'div[role="article"]',
    ]

    # Nội dung text của bài viết
    POST_TEXT_SELECTORS = [
        '[data-ad-rendering-role="story_message"]',
        '[data-ad-comet-preview="message"]',
        '[data-ad-preview="message"]',
        'div[dir="auto"][style*="text-align"]',
        'div[dir="auto"]',
    ]

    # Tên tác giả
    AUTHOR = '[data-ad-rendering-role="profile_name"] a, h2 a, h3 a, strong a'

    # Link bài viết
    POST_LINK = 'a[href*="/posts/"], a[href*="story_fbid"], a[href*="permalink"]'
    # Khi đã đăng nhập, link bài chỉ là "?__cft__..." cho tới khi rê chuột vào.
    HIDDEN_POST_LINK = 'a[href^="?"]'
    TOOLTIP = '[role="tooltip"]'

    # Nút đóng popup (nếu có)
    CLOSE_POPUP = '[aria-label="Close"], [aria-label="Đóng"]'

    # Cookie consent
    ACCEPT_COOKIES = '[data-cookiebanner="accept_button"], button:has-text("Allow essential")'


VN_TZ = timezone(timedelta(hours=7))


def parse_fb_time(label: Optional[str], now: datetime = None) -> Optional[datetime]:
    """
    Đổi nhãn giờ của Facebook thành thời điểm MUỘN NHẤT bài có thể được đăng
    ("27 Tháng 5" → cuối ngày 27/5), để không loại nhầm bài mới. None = không hiểu.
    """
    now = (now or datetime.now(timezone.utc)).astimezone(VN_TZ)
    s = unicodedata.normalize('NFC', ' '.join((label or '').split())).lower()
    if s in ('vừa xong', 'just now'):
        return now
    m = re.fullmatch(r'(\d+)\s*(giây|phút|giờ|ngày|tuần|năm|s|m|h|d|w|y)(?: trước)?', s)
    if m:
        unit = {'giây': 1, 's': 1, 'phút': 60, 'm': 60, 'giờ': 3600, 'h': 3600, 'ngày': 86400, 'd': 86400,
                'tuần': 604800, 'w': 604800, 'năm': 31536000, 'y': 31536000}[m[2]]
        return now - timedelta(seconds=int(m[1]) * unit)
    clock = r'(?:,?\s*(?:lúc\s*)?(\d{1,2}):(\d{2}))?'
    try:
        m = re.fullmatch(r'(hôm qua|hôm nay)' + clock, s)
        if m:
            day = now - timedelta(days=m[1] == 'hôm qua')
            return min(now, day.replace(hour=int(m[2] or 23), minute=int(m[3] or 59), second=59))
        m = re.fullmatch(r'(?:(?:thứ \w+|chủ nhật),\s*)?(\d{1,2}) tháng (\d{1,2})(?:,?\s*(\d{4}))?' + clock, s)
        if m:
            posted = datetime(int(m[3] or now.year), int(m[2]), int(m[1]),
                              int(m[4] or 23), int(m[5] or 59), 59, tzinfo=VN_TZ)
            if not m[3] and posted.date() > now.date():
                posted = posted.replace(year=now.year - 1)
            return min(now, posted)
    except ValueError:
        pass
    return None


def post_identity(href: str, group_id: str, text: str) -> tuple[str, str]:
    """
    (post_id, url) ổn định giữa các lần quét, bỏ tham số theo dõi trong link.
    Bài không lấy được link có url riêng theo nội dung, vì url là duy nhất trong DB:
    dùng chung link nhóm thì từ bài thứ hai sẽ bị coi là trùng và mất.
    """
    base = f'https://www.facebook.com/groups/{group_id}'
    m = re.search(r'(?:/posts/|/permalink/|story_fbid=)(\w+)', href or '')
    if m:
        return f'{group_id}_{m[1]}'[:100], f'{base}/posts/{m[1]}/'
    digest = hashlib.md5(text.encode('utf-8')).hexdigest()[:16]
    return f'pw_{group_id}_{digest}', f'{base}#bai-{digest}'


class FacebookPlaywrightCrawler(BaseCrawler):
    """
    Crawler Facebook Group dùng Playwright.
    Lấy bài của TẤT CẢ thành viên, không chỉ admin/token-owner.
    """

    PLATFORM = 'FACEBOOK'

    def __init__(
        self,
        email: str = None,
        password: str = None,
        group_ids: list[str] = None,
        lookback_hours: int = 6,
        max_posts_per_group: int = 50,
        scroll_times: int = 8,
        headless: bool = True,
        slow_mo: int = 500,
    ):
        """
        Args:
            email:               Tài khoản Facebook (email/số điện thoại).
                                 None → đọc từ settings.FB_EMAIL
            password:            Mật khẩu Facebook.
                                 None → đọc từ settings.FB_PASSWORD
            group_ids:           Danh sách Group ID cần crawl.
                                 None → đọc từ settings.FB_GROUP_IDS
            lookback_hours:      Chỉ lấy bài trong N giờ gần đây.
            max_posts_per_group: Số bài tối đa mỗi group.
            scroll_times:        Số lần scroll để load thêm bài.
            headless:            True = chạy ngầm, False = mở cửa sổ trình duyệt.
            slow_mo:             Độ trễ giữa các thao tác (ms). Tăng nếu bị detect.
        """
        from django.conf import settings

        self.email    = email    or getattr(settings, 'FB_EMAIL',    None)
        self.password = password or getattr(settings, 'FB_PASSWORD', None)
        self.group_ids = [g for g in (str(g).strip() for g in
                          (group_ids or getattr(settings, 'FB_GROUP_IDS', []))) if g]
        self.lookback_hours      = lookback_hours
        self.max_posts_per_group = max_posts_per_group
        self.scroll_times        = scroll_times
        self.headless            = headless
        self.slow_mo             = slow_mo
        self.warnings: list[str] = []
        self.group_results: dict[str, tuple[bool, str, int]] = {}   # mã nhóm → (ok, thông báo, số bài)
        self._seen_texts: set[str] = set()   # bài đã đọc trong nhóm đang quét
        self._old_streak         = 0         # số bài cũ gặp liên tiếp
        self.login_problem       = ''  # lý do đăng nhập thất bại, viết cho admin
        self.skipped_old         = 0   # bài cũ hơn lookback_hours
        self.unknown_time        = 0   # bài giữ lại vì không đọc được giờ đăng

    # ─── Public ───────────────────────────────────────────────────────────────

    def fetch(self) -> list[CrawledItem]:
        """
        Quét các nhóm. Raise CrawlError nếu không đọc được nhóm nào.
        Lỗi một phần (chưa đăng nhập, một nhóm hỏng) nằm trong self.warnings.
        """
        self.warnings, self.group_results, self.skipped_old, self.unknown_time = [], {}, 0, 0
        if not self.group_ids:
            raise CrawlError('Chưa cấu hình nhóm Facebook nào để quét.')

        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            logger.error("[FB-PW] Playwright chưa cài. Chạy: pip install playwright && python -m playwright install chromium")
            raise CrawlError('Máy chủ chưa cài Playwright nên không quét được Facebook.')

        results: list[CrawledItem] = []
        failed: list[str] = []

        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                headless=self.headless,
                slow_mo=self.slow_mo,
                args=[
                    '--no-sandbox',
                    '--disable-blink-features=AutomationControlled',
                    '--disable-dev-shm-usage',
                ],
            )
            try:
                context = browser.new_context(
                    viewport={'width': 1280, 'height': 900},
                    user_agent=(
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                        'AppleWebKit/537.36 (KHTML, like Gecko) '
                        'Chrome/120.0.0.0 Safari/537.36'
                    ),
                    locale='vi-VN',
                    timezone_id='Asia/Ho_Chi_Minh',
                )

                # Áp dụng stealth để bypass bot detection
                self._apply_stealth(context)
                self._ensure_login(context)

                # Crawl từng group
                page = context.new_page()
                for group_id in self.group_ids:
                    old_before = self.skipped_old
                    try:
                        posts = self._crawl_group(page, group_id)
                        self.group_results[group_id] = (
                            True, f'Đọc được {len(posts)} bài, bỏ qua {self.skipped_old - old_before} bài cũ.', len(posts))
                        results.extend(posts)
                        logger.info(f"[FB-PW] Group {group_id}: {len(posts)} bài → PhoBERT phân loại")
                    except CrawlError as exc:
                        failed.append(str(exc))
                        self.group_results[group_id] = (False, str(exc), 0)
                        logger.warning(f"[FB-PW] {exc}")
                    except Exception as exc:
                        failed.append(f'Nhóm {group_id}: lỗi khi mở trang.')
                        self.group_results[group_id] = (False, 'Lỗi khi mở trang.', 0)
                        logger.error(f"[FB-PW] Lỗi crawl group {group_id}: {exc}", exc_info=True)
            finally:
                browser.close()

        self.warnings.extend(failed)
        if len(failed) == len(self.group_ids):
            raise CrawlError('Không đọc được nhóm Facebook nào. ' + ' '.join(self.warnings))

        logger.info(f"[FB-PW] Tổng {len(results)} bài thu thập, bỏ {self.skipped_old} bài cũ")
        return results

    def login_in_window(self, wait_seconds: int = 300) -> bool:
        """Mở cửa sổ trình duyệt để người dùng tự nhập mã xác minh, rồi lưu phiên cho các lần quét sau."""
        from playwright.sync_api import sync_playwright
        if not self.email or not self.password:
            self.login_problem = 'Chưa khai FB_EMAIL / FB_PASSWORD trong .env.'
            return False
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=self.headless)
            try:
                context = browser.new_context(locale='vi-VN', timezone_id='Asia/Ho_Chi_Minh')
                self._apply_stealth(context)
                if not self._login(context, wait_seconds):
                    return False
                self._save_session(context)
                return True
            finally:
                browser.close()

    def _ensure_login(self, context) -> None:
        """Khôi phục hoặc tạo phiên đăng nhập; không được thì vẫn đọc nhóm công khai."""
        if self._restore_session(context):
            return
        context.clear_cookies()
        if self.email and self.password and self._login(context):
            self._save_session(context)
            return
        context.clear_cookies()
        reason = self.login_problem or 'Chưa khai FB_EMAIL / FB_PASSWORD trong .env.'
        self.warnings.append(f'Chưa đăng nhập được Facebook nên chỉ đọc được vài bài của nhóm công khai. {reason}')
        logger.warning("[FB-PW] Không đăng nhập được → đọc nhóm công khai ở chế độ khách.")

    # ─── Session management ───────────────────────────────────────────────────

    def _apply_stealth(self, context) -> None:
        """Thêm script stealth để tránh bị Facebook detect là bot."""
        try:
            # pyrefly: ignore[missing-import]
            from playwright_stealth import stealth_sync
            # stealth_sync áp dụng lên page, không phải context
            # → sẽ áp dụng khi tạo page
            self._stealth_fn = stealth_sync
        except ImportError:
            self._stealth_fn = None
            logger.warning("[FB-PW] playwright-stealth chưa cài. Bot detection có thể xảy ra.")

        # Inject script để ẩn webdriver flag
        context.add_init_script("""
            Object.defineProperty(navigator, 'webdriver', {
                get: () => undefined,
            });
            Object.defineProperty(navigator, 'plugins', {
                get: () => [1, 2, 3, 4, 5],
            });
            Object.defineProperty(navigator, 'languages', {
                get: () => ['vi-VN', 'vi', 'en-US', 'en'],
            });
        """)

    def _restore_session(self, context) -> bool:
        """Load cookie từ file để bỏ qua bước login."""
        if not COOKIE_FILE.exists():
            return False
        try:
            cookies = json.loads(COOKIE_FILE.read_text(encoding='utf-8'))
            context.add_cookies(cookies)
            logger.info(f"[FB-PW] Session khôi phục từ {COOKIE_FILE}")
            # Kiểm tra session còn hợp lệ không
            page = context.new_page()
            page.goto('https://www.facebook.com/', timeout=20000)
            page.wait_for_load_state('domcontentloaded')
            is_logged = self._is_logged_in(page)
            page.close()
            if not is_logged:
                logger.warning("[FB-PW] Session cookie đã hết hạn → sẽ login lại.")
                COOKIE_FILE.unlink(missing_ok=True)
                return False
            return True
        except Exception as exc:
            logger.warning(f"[FB-PW] Không thể khôi phục session: {exc}")
            return False

    def _save_session(self, context) -> None:
        """Lưu cookie hiện tại ra file."""
        try:
            cookies = context.cookies()
            COOKIE_FILE.write_text(
                json.dumps(cookies, ensure_ascii=False, indent=2),
                encoding='utf-8',
            )
            logger.info(f"[FB-PW] Session đã lưu vào {COOKIE_FILE}")
        except Exception as exc:
            logger.warning(f"[FB-PW] Không thể lưu session: {exc}")

    def _is_logged_in(self, page) -> bool:
        """Đã đăng nhập khi có cookie c_user; trang công khai vẫn mở được ở chế độ khách."""
        if 'login' in page.url or 'checkpoint' in page.url or 'two_step' in page.url:
            return False
        return any(c['name'] == 'c_user' for c in page.context.cookies('https://www.facebook.com'))

    def _wait_logged_in(self, page, seconds: int) -> bool:
        for _ in range(seconds):
            if self._is_logged_in(page):
                return True
            page.wait_for_timeout(1000)
        return self._is_logged_in(page)

    # ─── Login flow ───────────────────────────────────────────────────────────

    def _login(self, context, wait_seconds: int = 20) -> bool:
        """
        Tự động đăng nhập Facebook.
        Trả về True nếu thành công.
        """
        page = context.new_page()
        if self._stealth_fn:
            self._stealth_fn(page)

        try:
            logger.info("[FB-PW] Dang dang nhap Facebook...")

            # Vào trang chủ trước, chờ load xong rồi mới điền form
            page.goto('https://www.facebook.com/', timeout=30000)
            page.wait_for_load_state('domcontentloaded')
            page.wait_for_timeout(2000)

            # Chấp nhận cookie nếu có popup
            self._dismiss_cookie_banner(page)
            page.wait_for_timeout(1000)

            # Facebook hay đổi id của các ô; thuộc tính name ổn định hơn.
            email_box = page.locator('input[name="email"], #email').first
            pass_box = page.locator('input[name="pass"], #pass').first
            try:
                email_box.fill(self.email, timeout=10000)
                pass_box.fill(self.password, timeout=5000)
            except Exception:
                self.login_problem = 'Trang đăng nhập Facebook đã đổi giao diện, hệ thống không tìm thấy ô nhập.'
                logger.error("[FB-PW] Không tìm thấy ô email/mật khẩu.")
                page.close()
                return False

            # Gửi bằng phím Enter: không phụ thuộc nút Đăng nhập là <button> hay <div>.
            pass_box.press('Enter')

            logged_in = self._wait_logged_in(page, wait_seconds)
            if logged_in:
                logger.info("[FB-PW] Đăng nhập thành công!")
            elif any(mark in page.url for mark in ('checkpoint', 'two_step', 'two_factor', 'auth_platform')):
                self.login_problem = ('Facebook đòi xác minh tài khoản. Hãy chạy lệnh '
                                      '"manage.py fb_login" trên máy chủ và nhập mã trên cửa sổ hiện ra.')
                logger.warning("[FB-PW] Facebook yêu cầu xác minh (2FA/checkpoint).")
            else:
                self.login_problem = 'Facebook không chấp nhận đăng nhập, hãy kiểm tra email và mật khẩu trong .env.'
                logger.error("[FB-PW] Đăng nhập thất bại.")
            page.close()
            return logged_in

        except Exception as exc:
            self.login_problem = 'Không mở được trang đăng nhập Facebook.'
            logger.error(f"[FB-PW] Lỗi trong quá trình đăng nhập: {type(exc).__name__}")
            page.close()
            return False

    def _dismiss_cookie_banner(self, page) -> None:
        """Đóng popup cookie consent nếu xuất hiện."""
        try:
            btn = page.locator(FBSelectors.ACCEPT_COOKIES).first
            if btn.is_visible(timeout=3000):
                btn.click()
                page.wait_for_timeout(500)
        except Exception:
            pass

    # ─── Group crawling ───────────────────────────────────────────────────────

    def _crawl_group(self, page, group_id: str) -> list[CrawledItem]:
        """
        Vào trang group, scroll feed và lấy bài viết.
        """
        url = f"https://www.facebook.com/groups/{group_id}/?sorting_setting=CHRONOLOGICAL"
        logger.info(f"[FB-PW] Mo group: {url}")

        page.goto(url, timeout=30000)
        page.wait_for_load_state('domcontentloaded')

        # Headless cần thêm thời gian để render đủ JS
        page.wait_for_timeout(5000)

        if 'login' in page.url or 'checkpoint' in page.url:
            raise CrawlError(f'Nhóm {group_id}: Facebook yêu cầu đăng nhập mới xem được.')

        # Đóng popup nếu có
        self._dismiss_popups(page)

        # Chờ bài viết xuất hiện trong DOM trước khi scroll
        try:
            page.wait_for_selector(', '.join([FBSelectors.MEMBER_POSTS, *FBSelectors.POST_CONTAINERS]), timeout=10000)
        except Exception:
            logger.warning("[FB-PW] Khong tim thay bai viet sau 10s, van tiep tuc scroll...")

        # Đọc xen kẽ với cuộn: khi đã đăng nhập, bài cuộn qua sẽ biến mất khỏi trang.
        self._seen_texts, self._old_streak = set(), 0
        results = self._parse_posts(page, group_id)
        for i in range(self.scroll_times):
            # Bài xếp mới nhất trước: gặp nhiều bài cũ liên tiếp là đã hết khoảng giờ cần quét
            # (không dừng ở bài cũ đầu tiên vì đó có thể là bài ghim).
            if self._old_streak >= 5 or len(results) >= self.max_posts_per_group:
                break
            page.keyboard.press('End')
            page.wait_for_timeout(2000 + i * 200)   # Tăng dần để tránh rate-limit
            results.extend(self._parse_posts(page, group_id))

        if not self._seen_texts:
            raise CrawlError(f'Nhóm {group_id}: không thấy bài viết nào (nhóm kín, sai mã nhóm hoặc Facebook đổi giao diện).')
        return results[:self.max_posts_per_group]

    def _dismiss_popups(self, page) -> None:
        """Đóng các popup như "Turn on notifications", "See More"."""
        try:
            close_btns = page.locator(FBSelectors.CLOSE_POPUP)
            for i in range(close_btns.count()):
                try:
                    close_btns.nth(i).click(timeout=1000)
                    page.wait_for_timeout(300)
                except Exception:
                    pass
        except Exception:
            pass

    def _visible_posts(self, page) -> list:
        """Các ô bài đang có trên trang, cho cả giao diện thành viên lẫn giao diện khách."""
        numbers = page.locator(FBSelectors.MEMBER_POSTS).evaluate_all(
            "nodes => nodes.map(n => n.getAttribute('aria-posinset'))")
        if numbers:
            return [page.locator(f'[role="feed"] [aria-posinset="{int(n)}"]').first for n in numbers]
        for selector in FBSelectors.POST_CONTAINERS:
            articles = page.locator(selector)
            count = articles.count()
            if count:
                return [articles.nth(i) for i in range(count)]
        return []

    def _parse_posts(self, page, group_id: str) -> list[CrawledItem]:
        """
        Đọc các bài CHƯA đọc đang có trên trang. KHÔNG lọc từ khóa SOS, việc đó của model.
        Chỉ bỏ qua bài không có chữ, quá ngắn (<10 ký tự) hoặc cũ hơn lookback_hours.
        """
        results: list[CrawledItem] = []
        cutoff = datetime.now(timezone.utc) - timedelta(hours=self.lookback_hours)

        for article in self._visible_posts(page):
            try:
                text = self._read_text(article)
                # So toàn bộ nội dung (bài theo mẫu thường giống nhau phần đầu)
                sig = text.lower()
                if len(text) < 10 or sig in self._seen_texts:
                    continue
                post_data = self._extract_post_data(page, article, group_id, text)
                self._seen_texts.add(sig)

                posted_at = post_data['posted_at']
                if posted_at and posted_at < cutoff:
                    self.skipped_old += 1
                    self._old_streak += 1
                    continue
                self._old_streak = 0
                results.append(self._build_item(post_data, group_id))
                self.unknown_time += posted_at is None
            except Exception as exc:
                # Chưa đánh dấu đã đọc, nên lượt sau sẽ thử lại bài này.
                logger.debug(f"[FB-PW] Bỏ qua một bài: {exc}")

        return results

    def _read_text(self, article) -> str:
        """Nội dung bài, sau khi mở rộng phần "Xem thêm"."""
        for selector in FBSelectors.POST_TEXT_SELECTORS:
            box = article.locator(selector).first
            if not box.count():
                continue
            more = box.get_by_role('button', name=re.compile(r'^(Xem thêm|See more)$'))
            if more.count():
                try:
                    more.first.click(timeout=1500)
                    article.page.wait_for_timeout(300)
                except Exception:
                    pass
            text = box.inner_text(timeout=2000).strip()
            if text:
                return text
        return ''

    def _hover_post_link(self, page, article) -> tuple[str, Optional[datetime]]:
        """Rê chuột vào giờ đăng để Facebook hiện link bài và giờ chính xác."""
        tooltip = page.locator(FBSelectors.TOOLTIP)
        links = article.locator(FBSelectors.HIDDEN_POST_LINK)
        for i in range(min(links.count(), 3)):
            link = links.nth(i)
            handle = link.element_handle(timeout=1000)   # href sẽ đổi, locator theo href không còn khớp
            page.mouse.move(2, 2)
            try:
                tooltip.first.wait_for(state='hidden', timeout=2000)   # không đọc nhầm giờ của bài trước
                handle.scroll_into_view_if_needed(timeout=2000)
                handle.hover(timeout=2000)
                tooltip.first.wait_for(state='visible', timeout=2500)
                posted_at = parse_fb_time(tooltip.first.inner_text(timeout=1000))
            except Exception:
                posted_at = None
            href = handle.get_attribute('href') or ''
            if posted_at or not href.startswith('?'):
                return href, posted_at
        return '', None

    def _extract_post_data(self, page, article, group_id: str, text: str) -> dict:
        """Trích xuất dữ liệu thô từ một article element."""
        # --- Author ---
        author = ''
        try:
            author_el = article.locator(FBSelectors.AUTHOR).first
            if author_el.count() > 0:
                author = author_el.inner_text(timeout=1000).strip()
        except Exception:
            pass

        # --- Link bài + giờ đăng ---
        # Giao diện khách: giờ là chữ của chính link bài ("3 giờ", "27 Tháng 5"). Đã đăng nhập:
        # phải rê chuột. Không đọc được thì để None: bài vẫn được giữ, vì bỏ nhầm một lời cầu
        # cứu tệ hơn thừa một bài cũ.
        href, posted_at = '', None
        try:
            link_el = article.locator(FBSelectors.POST_LINK).first
            if link_el.count() > 0:
                href = link_el.get_attribute('href', timeout=1000) or ''
                for label in (link_el.get_attribute('aria-label', timeout=1000),
                              link_el.inner_text(timeout=1000)):
                    posted_at = posted_at or parse_fb_time(label)
            if not posted_at:
                hidden_href, posted_at = self._hover_post_link(page, article)
                href = href or hidden_href
        except Exception:
            pass

        post_id, post_url = post_identity(href, group_id, text)
        return {'text': text, 'author': author, 'posted_at': posted_at, 'url': post_url, 'id': post_id}

    # ─── Helpers ──────────────────────────────────────────────────────────────

    def _is_sos(self, text: str) -> bool:
        text_lower = text.lower()
        return any(kw in text_lower for kw in MANDATORY_KEYWORDS)

    def _extract_address(self, text: str) -> str:
        for pattern in ADDRESS_PATTERNS:
            m = re.search(pattern, text, re.IGNORECASE)
            if m:
                return m.group(0).strip()[:200]
        return ''

    def _extract_people_count(self, text: str) -> int:
        for pattern in PEOPLE_PATTERNS:
            m = re.search(pattern, text, re.IGNORECASE)
            if m:
                try:
                    return int(m.group(1))
                except (IndexError, ValueError):
                    pass
        return 0

    def _extract_phone(self, text: str) -> str:
        for pattern in PHONE_PATTERNS:
            m = re.search(pattern, text, re.IGNORECASE)
            if m:
                return re.sub(r'[\s.-]', '', m.group(1))
        return ''

    def _build_item(self, post_data: dict, group_id: str) -> CrawledItem:
        """Chuyển đổi raw post data → CrawledItem chuẩn."""
        text   = post_data['text']
        author = post_data.get('author', '')
        url    = post_data.get('url', '')
        pid    = post_data.get('id', '')

        item = CrawledItem(
            source_platform = self.PLATFORM,
            source_url      = url,
            raw_title       = (text[:100] + '...') if len(text) > 100 else text,
            raw_content     = text,
            posted_at       = post_data.get('posted_at'),
        )

        # Metadata đặc thù Facebook
        item.facebook_post_id       = pid
        item.facebook_author        = author
        item.extracted_address      = self._extract_address(text)
        item.extracted_phone        = self._extract_phone(text)
        item.extracted_people_count = self._extract_people_count(text)
        item.has_media              = False   # TODO: check hình ảnh trong bài
        item.fb_reactions_count     = 0       # Chưa parse reactions

        return item


# ─── Quick test ───────────────────────────────────────────────────────────────

def _manual_test():
    """
    Chạy thử trực tiếp (không qua Django):
        python -m ai.crawlers.fb_playwright_crawler
    """
    import sys, os
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'sentinel.settings')

    import django
    django.setup()

    logging.basicConfig(level=logging.INFO, format='%(levelname)s  %(message)s')

    crawler = FacebookPlaywrightCrawler(
        headless=False,   # Bật cửa sổ để debug
        slow_mo=800,
        scroll_times=5,
        max_posts_per_group=30,
    )
    items = crawler.fetch()
    print(f"\n{'='*60}")
    print(f"Tổng bài SOS: {len(items)}")
    for it in items:
        print(f"  [{it.facebook_author}] {it.raw_title[:80]}")
        print(f"    Phone: {it.extracted_phone} | People: {it.extracted_people_count}")
        print(f"    URL: {it.source_url}")


if __name__ == '__main__':
    _manual_test()
