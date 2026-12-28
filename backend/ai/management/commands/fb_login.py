"""
Đăng nhập Facebook một lần trên cửa sổ trình duyệt và lưu phiên cho crawler.

    python manage.py fb_login

Dùng khi Facebook đòi mã xác minh, vì crawler chạy ngầm không tự nhập mã được.
"""
from django.core.management.base import BaseCommand, CommandError

from ai.crawlers.fb_playwright_crawler import FacebookPlaywrightCrawler


class Command(BaseCommand):
    help = 'Đăng nhập Facebook trên cửa sổ trình duyệt và lưu phiên cho crawler'

    def handle(self, *args, **options):
        self.stdout.write('Đang mở Facebook. Nếu được hỏi mã xác minh, hãy nhập trên cửa sổ đó (tối đa 5 phút).')
        crawler = FacebookPlaywrightCrawler(headless=False)
        if not crawler.login_in_window():
            raise CommandError(crawler.login_problem or 'Chưa đăng nhập được.')
        self.stdout.write(self.style.SUCCESS('Đã đăng nhập và lưu phiên. Có thể đóng cửa sổ này và quét trên web.'))
