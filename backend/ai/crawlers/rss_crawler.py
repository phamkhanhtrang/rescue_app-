"""
ai/crawlers/rss_crawler.py
==========================
Đọc các nguồn RSS đang bật trong bảng CrawlSource (trang Thu thập tin → Quản lý nguồn),
lọc bài liên quan thiên tai rồi trả về CrawledItem.
"""

import logging
from concurrent.futures import ThreadPoolExecutor

from .base_crawler import BaseCrawler, CrawledItem, CrawlError
from .feed_reader import read_feed

logger = logging.getLogger(__name__)


class RSSCrawler(BaseCrawler):

    def __init__(self, platforms: list[str] = None):
        """platforms: chỉ quét các mã báo này, ví dụ ['VNEXPRESS']. None = mọi nguồn đang bật."""
        self.platforms = platforms
        self.warnings: list[str] = []   # nguồn lỗi trong lần quét này

    def fetch(self) -> list[CrawledItem]:
        from ai.models import CrawlSource
        self.warnings = []
        sources = CrawlSource.objects.filter(kind='NEWS', enabled=True)
        if self.platforms:
            sources = sources.filter(code__in=self.platforms)
        sources = list(sources)
        if not sources:
            raise CrawlError('Chưa bật nguồn báo nào. Hãy mở Quản lý nguồn để bật.')

        # Chỉ phần tải trang chạy song song; ghi DB vẫn ở luồng này.
        with ThreadPoolExecutor(max_workers=6) as pool:
            outcomes = list(pool.map(self._read, [source.url for source in sources]))

        results = []
        for source, (entries, error) in zip(sources, outcomes):
            if error:
                self.warnings.append(f'{source.name}: {error}')
                source.record(False, error)
                continue
            items = [CrawledItem(source_platform=source.code, source_url=e['link'],
                                 raw_title=e['title'], raw_content=e['summary'], posted_at=e['posted_at'])
                     for e in entries if self.is_disaster_related(f"{e['title']} {e['summary']}")]
            source.record(True, f'Đọc được {len(entries)} bài, {len(items)} bài liên quan thiên tai.', len(items))
            results.extend(items)

        if len(self.warnings) == len(sources):
            raise CrawlError('Không đọc được nguồn báo nào. ' + ' '.join(self.warnings))
        logger.info(f"[RSSCrawler] Tổng: {len(results)} bài liên quan thiên tai")
        return results

    @staticmethod
    def _read(url):
        try:
            return read_feed(url)[1], None
        except CrawlError as exc:
            return [], str(exc)
        except Exception:
            logger.exception('[RSSCrawler] Lỗi feed %s', url)
            return [], 'Lỗi khi đọc nguồn.'
