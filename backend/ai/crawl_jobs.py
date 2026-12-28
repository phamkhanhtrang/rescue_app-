"""
ai/crawl_jobs.py
================
Hẹn giờ và khóa chống chồng cho các lượt quét tin.

Trạng thái nằm trong bảng CrawlJob (mỗi loại quét một dòng), nên nhiều tiến
trình hoặc nhiều máy dùng chung database vẫn chỉ có một lượt quét tại một thời điểm.
Bộ hẹn giờ là một luồng nền do sentinel/wsgi.py và asgi.py khởi động.
"""

import logging
import threading
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections
from django.db.models import Q
from django.utils import timezone

from .crawlers.base_crawler import CrawlError

logger = logging.getLogger(__name__)

NEWS, FACEBOOK = 'NEWS', 'FACEBOOK'
INTERVALS = (0, 5, 15, 30, 60, 180)     # phút; 0 = tắt
TICK_SECONDS = 20
# Lượt quét bị ngắt giữa chừng (tắt server) không tự nhả khóa; quá thời gian này coi như đã chết.
STALE_AFTER = {NEWS: timedelta(minutes=10), FACEBOOK: timedelta(minutes=30)}


class JobBusy(Exception):
    """Đang có một lượt quét cùng loại."""


def get_job(kind):
    from .models import CrawlJob
    return CrawlJob.objects.get_or_create(kind=kind)[0]


def is_running(job, now=None):
    return bool(job.running_since and job.running_since > (now or timezone.now()) - STALE_AFTER[job.kind])


def _claim(kind, only_if_due=False):
    """Giành quyền quét bằng một câu UPDATE có điều kiện. Trả về mốc bắt đầu, hoặc None."""
    from .models import CrawlJob
    job, now = get_job(kind), timezone.now()
    rows = CrawlJob.objects.filter(kind=kind).filter(
        Q(running_since__isnull=True) | Q(running_since__lte=now - STALE_AFTER[kind]))
    if only_if_due:
        rows = rows.filter(interval_minutes__gt=0, next_run_at__lte=now)
    interval = job.interval_minutes
    claimed = rows.filter(interval_minutes=interval).update(
        running_since=now, last_started_at=now,
        next_run_at=now + timedelta(minutes=interval) if interval else None)
    return now if claimed else None


def _finish(kind, token, ok, message, saved=0):
    from .models import CrawlJob
    CrawlJob.objects.filter(kind=kind, running_since=token).update(
        running_since=None, last_finished_at=timezone.now(), last_ok=ok, last_message=message[:1000], last_saved=saved)


def _run_claimed(kind, token, fn):
    try:
        stats = fn()
    except Exception as exc:
        _finish(kind, token, False, str(exc) if isinstance(exc, CrawlError) else 'Lỗi hệ thống khi quét.')
        raise
    message = f"Đọc được {stats['crawled']} bài, lưu {stats['saved']} bài mới."
    if stats.get('errors'):
        message += f" {stats['errors']} bài xử lý lỗi."
    _finish(kind, token, True, ' '.join([message, *stats.get('warnings', [])]), stats['saved'])
    return stats


def run_job(kind, fn):
    """Chạy lượt quét do admin bấm. Raise JobBusy nếu đang có lượt khác."""
    token = _claim(kind)
    if token is None:
        raise JobBusy('Đang có một lượt quét chạy, vui lòng chờ lượt đó xong.')
    return _run_claimed(kind, token, fn)


def set_interval(minutes):
    """Đổi lịch quét báo chí. Bật lịch thì quét lượt đầu ngay ở nhịp kiểm tra kế tiếp."""
    from .models import CrawlJob
    get_job(NEWS)
    CrawlJob.objects.filter(kind=NEWS).update(
        interval_minutes=minutes, next_run_at=timezone.now() if minutes else None)


def run_due():
    """Quét báo chí nếu đã đến giờ. Trả về True nếu có chạy."""
    from .crawler_pipeline import run_crawl_pipeline
    from .models import CrawlJob
    if not CrawlJob.objects.filter(kind=NEWS, interval_minutes__gt=0, next_run_at__lte=timezone.now()).exists():
        return False
    token = _claim(NEWS, only_if_due=True)
    if token is None:
        return False
    _run_claimed(NEWS, token, run_crawl_pipeline)
    return True


def describe(kind):
    job, now = get_job(kind), timezone.now()
    running = is_running(job, now)
    return {
        'interval_minutes': job.interval_minutes,
        'running': running,
        'next_run_at': job.next_run_at,
        # Quá giờ mà chưa chạy: bộ hẹn giờ trên máy chủ không hoạt động.
        'overdue': bool(job.interval_minutes and job.next_run_at and not running
                        and job.next_run_at < now - timedelta(minutes=2)),
        'last_started_at': job.last_started_at,
        'last_finished_at': job.last_finished_at,
        'last_ok': job.last_ok,
        'last_message': job.last_message,
        'last_saved': job.last_saved,
    }


_start_lock = threading.Lock()
_thread = None


def _loop():
    failing = False
    pause = threading.Event()
    while True:
        close_old_connections()
        try:
            run_due()
            failing = False
        except CrawlError as exc:
            logger.warning('[Crawl Scheduler] %s', exc)
        except Exception:
            # Ví dụ mất kết nối DB hoặc chưa migrate: ghi log một lần rồi tiếp tục thử.
            if not failing:
                logger.exception('[Crawl Scheduler] Lỗi, sẽ thử lại sau %s giây', TICK_SECONDS)
            failing = True
        finally:
            close_old_connections()
        pause.wait(TICK_SECONDS)


def start_scheduler():
    global _thread
    if not getattr(settings, 'CRAWL_SCHEDULER_ENABLED', True):
        return
    with _start_lock:
        if _thread is None:
            _thread = threading.Thread(target=_loop, name='crawl-scheduler', daemon=True)
            _thread.start()
