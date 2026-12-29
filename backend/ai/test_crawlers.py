from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from accounts.models import User
from .crawlers.base_crawler import CrawlError, CrawledItem, clean_text
from .crawlers.fb_playwright_crawler import (
    FacebookPlaywrightCrawler, VN_TZ, parse_fb_time, post_identity)
from .crawlers.rss_crawler import RSSCrawler
from .crawlers.feed_reader import entry_time, fetch_public
from . import crawl_jobs
from .models import CrawledArticle, CrawlJob, CrawlSource
from .source_api import clean_post_url, parse_group, source_code

NOW = datetime(2026, 12, 28, 12, 0, tzinfo=VN_TZ)


class KeywordTests(SimpleTestCase):
    def test_matches_whole_words_only(self):
        related = RSSCrawler().is_disaster_related
        for text in ['Bão số 5 đổ bộ', 'B&atilde;o số 5', 'B&amp;atilde;o số 5', 'Lũ lên nhanh', 'Chống ngập, sạt lở', 'SOS!']:
            self.assertTrue(related(text), text)
        for text in ['Thung lũng hoa', 'Lũy kế thu ngân sách', 'Bão giá vật liệu', '<img src="x/flood.jpg"> Đón Tết']:
            self.assertFalse(related(text), text)

    def test_clean_text(self):
        self.assertEqual(clean_text('<a href="x">Tri&ecirc;̀u</a>  cường'), 'Triều cường')


def add_source(name, url, **kwargs):
    return CrawlSource.objects.create(kind='NEWS', code=source_code(name), name=name, url=url, **kwargs)


class RSSTests(TestCase):
    def setUp(self):
        CrawlSource.objects.all().delete()  # bỏ các nguồn mặc định do migration nạp sẵn
        self.good = add_source('Báo Đà Nẵng', 'https://good.vn/rss')
        self.bad = add_source('Tuổi Trẻ', 'https://bad.vn/rss')
        self.off = add_source('Tắt', 'https://off.vn/rss', enabled=False)

    def body(self, url):
        if 'good' not in url:
            raise CrawlError('Trang trả về lỗi 404.')
        return ('<rss version="2.0"><channel><title>t</title>'
                '<item><title>B&amp;atilde;o lớn</title><link>https://a.vn/1</link></item>'
                '<item><title>Lũ dữ</title><link>javascript:alert(1)</link></item>'
                '<item><title>Bóng đá</title><link>https://a.vn/2</link></item></channel></rss>').encode()

    def test_reads_enabled_sources_and_records_result(self):
        crawler = RSSCrawler()
        with patch('ai.crawlers.feed_reader.fetch_public', side_effect=self.body):
            items = crawler.fetch()
        self.assertEqual([(i.raw_title, i.source_platform) for i in items], [('Bão lớn', 'BAODANANG')])
        self.assertEqual(crawler.warnings, ['Tuổi Trẻ: Trang trả về lỗi 404.'])
        for source in (self.good, self.bad, self.off):
            source.refresh_from_db()
        self.assertEqual((self.good.last_ok, self.good.last_found, self.bad.last_ok, self.off.last_ok), (True, 1, False, None))

    def test_all_down_or_all_disabled_is_an_error(self):
        with patch('ai.crawlers.feed_reader.fetch_public', side_effect=CrawlError('x')), self.assertRaises(CrawlError):
            RSSCrawler().fetch()
        CrawlSource.objects.update(enabled=False)
        with self.assertRaisesMessage(CrawlError, 'Chưa bật nguồn báo nào'):
            RSSCrawler().fetch()

    def test_private_addresses_are_blocked(self):
        with patch('ai.crawlers.feed_reader.requests.get') as get:
            for url in ['http://127.0.0.1/rss', 'http://localhost:8000/', 'http://192.168.1.1/', 'http://169.254.169.254/',
                        'http://[::1]/', 'file:///etc/passwd', 'ftp://a.vn/x', 'http://[bad']:
                with self.assertRaises(CrawlError, msg=url):
                    fetch_public(url)
            get.assert_not_called()
            # Trang công khai chuyển hướng vào mạng nội bộ cũng bị chặn.
            get.return_value.__enter__.return_value = MagicMock(is_redirect=True, headers={'location': 'http://10.0.0.1/'})
            with self.assertRaisesMessage(CrawlError, 'mạng nội bộ'):
                fetch_public('http://8.8.8.8/')
            self.assertEqual(get.call_count, 1)


class ReviewQueueTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(User.objects.create_user(username='q-admin', phone='q-admin', role='ADMIN'))
        add_source('Tuổi Trẻ', 'https://tt.vn/rss')
        self.a, self.b, self.done, self.fb = [CrawledArticle.objects.create(
            source_platform=platform, source_url=f'https://a.vn/{n}', raw_content='x', content_hash=str(n), status=status)
            for n, (platform, status) in enumerate([('TUOITRE', 'ANALYZED'), ('VOV', 'ANALYZED'), ('VOV', 'APPROVED'), ('FACEBOOK', 'ANALYZED')])]

    def reject(self, ids, reason='Tin cũ'):
        return self.client.post('/ai/crawled/bulk-reject/', {'ids': ids, 'reason': reason}, format='json')

    def test_bulk_reject_only_pending_news(self):
        response = self.reject([str(x.pk) for x in (self.a, self.b, self.done, self.fb)])
        self.assertEqual(response.data, {'rejected': 2, 'skipped': 2})
        self.assertEqual(set(CrawledArticle.objects.filter(status='REJECTED')), {self.a, self.b})
        for ids in [[], None, ['x'], [1], 'abc']:
            self.assertEqual(self.reject(ids).status_code, 400, ids)
        self.assertEqual(self.reject([str(self.a.pk)], '').status_code, 400)
        self.client.force_authenticate(User.objects.create_user(username='q-c', phone='q-c', role='CITIZEN'))
        self.assertEqual(self.reject([str(self.a.pk)]).status_code, 403)

    def test_filter_by_source(self):
        data = self.client.get('/ai/crawled/', {'platform': 'VOV'}).data
        self.assertEqual((data['total'], data['summary']['total']), (2, 2))
        self.assertEqual([(s['name'], s['total'], s['pending']) for s in data['sources']], [('Tuổi Trẻ', 1, 1), ('VOV', 2, 1)])
        self.assertEqual(self.client.get('/ai/crawled/', {'platform': 'FACEBOOK'}).data['sources'], [])

    def test_entry_time(self):
        self.assertEqual(entry_time({'published': '5/28/2026 7:04:00\u202fPM'}), datetime(2026, 5, 28, 12, 4, tzinfo=timezone.utc))
        self.assertEqual(entry_time({'published_parsed': (2026, 5, 28, 1, 2, 3, 0, 0, 0)}), datetime(2026, 5, 28, 1, 2, 3, tzinfo=timezone.utc))
        for entry in [{}, {'published': 'hôm qua'}, {'published_parsed': (2999, 1, 1, 0, 0, 0, 0, 0, 0)}]:
            self.assertIsNone(entry_time(entry), entry)


class SourceApiTests(TestCase):
    def setUp(self):
        CrawlSource.objects.all().delete()  # bỏ các nguồn mặc định do migration nạp sẵn
        self.client = APIClient()
        self.client.force_authenticate(User.objects.create_user(username='src-admin', phone='src-admin', role='ADMIN'))

    def post(self, path, **data):
        return self.client.post(path, data, format='json')

    def test_add_toggle_delete_news(self):
        feed = ('Kênh A', [{'title': 'Bão số 9', 'summary': '', 'link': 'https://a.vn/1'}])
        with patch('ai.source_api.read_feed', return_value=feed):
            seen = self.post('/ai/sources/preview/', url='https://a.vn/rss').data
            self.assertEqual((seen['name'], seen['total'], seen['related'], CrawlSource.objects.count()), ('Kênh A', 1, 1, 0))
            self.assertEqual(self.post('/ai/sources/', kind='NEWS', url='https://a.vn/rss').status_code, 400)
            created = self.post('/ai/sources/', kind='NEWS', url='https://a.vn/rss', name='Facebook')
            self.assertEqual(created.status_code, 201)
            self.assertEqual(self.post('/ai/sources/', kind='NEWS', url='https://A.vn/rss', name='B').status_code, 409)
        source = CrawlSource.objects.get()
        self.assertNotEqual(source.code, 'FACEBOOK')
        path = f'/ai/sources/{source.pk}/'
        self.assertFalse(self.client.patch(path, {'enabled': False}, format='json').data['enabled'])
        self.assertEqual(self.client.patch(path, {'enabled': 'no'}, format='json').status_code, 400)
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.client.delete(path).status_code, 404)

    def test_unreadable_feed_is_not_saved(self):
        with patch('ai.source_api.read_feed', side_effect=CrawlError('Link này không phải RSS')):
            self.assertEqual(self.post('/ai/sources/', kind='NEWS', url='https://a.vn', name='A').status_code, 400)
        self.assertFalse(CrawlSource.objects.exists())

    def test_group_links(self):
        for link in ['https://www.facebook.com/groups/240801/?ref=share', 'facebook.com/groups/240801', '240801',
                     'https://m.facebook.com/groups/240801/posts/9/']:
            self.assertEqual(parse_group(link), '240801', link)
        self.assertEqual(parse_group('https://www.facebook.com/groups/cuuho.danang/'), 'cuuho.danang')
        for link in ['https://facebook.com/share/g/abc', 'https://facebook.com/groups/feed/', 'https://evil.vn/groups/123456',
                     'https://www.facebook.com/trang.a', 'https://facebook.com/groups/a%2Fb', '']:
            with self.assertRaises(CrawlError, msg=link):
                parse_group(link)
        self.assertEqual(self.post('/ai/sources/', kind='FACEBOOK', url='240801').status_code, 201)
        self.assertEqual(self.post('/ai/sources/', kind='FACEBOOK', url='fb', name='x').status_code, 400)
        self.assertEqual(self.post('/ai/sources/', kind='FACEBOOK', url='facebook.com/groups/240801').status_code, 409)

    def test_group_scan_uses_enabled_groups_and_records(self):
        on = CrawlSource.objects.create(kind='FACEBOOK', code='FACEBOOK', name='on', url='u1', external_id='1')
        CrawlSource.objects.create(kind='FACEBOOK', code='FACEBOOK', name='off', url='u2', external_id='2', enabled=False)

        def fetch(crawler):
            self.assertEqual(crawler.group_ids, ['1'])
            crawler.group_results = {'1': (False, 'nhóm kín', 0)}
            raise CrawlError('hỏng')
        with patch('ai.crawlers.fb_playwright_crawler.FacebookPlaywrightCrawler.fetch', autospec=True, side_effect=fetch):
            self.assertEqual(self.post('/ai/crawl/facebook/').status_code, 502)
        on.refresh_from_db()
        self.assertEqual((on.last_ok, on.last_message), (False, 'nhóm kín'))

    @patch('ai.sos_article_analysis.predict_article', side_effect=RuntimeError('offline'))
    def test_manual_post(self, predict):
        text = 'Gia đình tôi mắc kẹt ở Hòa Vang, liên hệ 0905123456'
        link = 'https://www.facebook.com/groups/9/posts/77/?__cft__[0]=abc'
        first = self.post('/ai/crawled/manual/', url=link, content=text, author='A')
        self.assertEqual((first.status_code, first.data['analyzed']), (201, False))
        article = CrawledArticle.objects.get()
        self.assertEqual((article.source_url, article.facebook_post_id, article.extracted_phone, article.status),
                         ('https://www.facebook.com/groups/9/posts/77/', '9_77', '0905123456', 'ANALYZED'))
        again = self.post('/ai/crawled/manual/', url='https://zalo.me/x', content=text)
        self.assertEqual((again.status_code, again.data['id']), (409, str(article.pk)))
        for url, content in [('javascript:alert(1)', text), ('', text), ('https://a.vn', 'ngắn'), ('https://a.vn', 'x' * 20001)]:
            self.assertEqual(self.post('/ai/crawled/manual/', url=url, content=content).status_code, 400)
        self.assertEqual(clean_post_url('https://www.facebook.com/permalink.php?story_fbid=1&id=2&fbclid=z', text)[1],
                         'https://www.facebook.com/permalink.php?story_fbid=1&id=2')

    def test_admin_only(self):
        self.client.force_authenticate(User.objects.create_user(username='src-c', phone='src-c', role='CITIZEN'))
        self.assertEqual(self.client.get('/ai/sources/').status_code, 403)
        for path in ['/ai/sources/', '/ai/sources/preview/', '/ai/crawled/manual/']:
            self.assertEqual(self.post(path, url='https://a.vn').status_code, 403, path)


class FacebookParsingTests(SimpleTestCase):
    def test_time_labels(self):
        cases = {
            '5 phút': NOW - timedelta(minutes=5), '3 giờ trước': NOW - timedelta(hours=3), '2d': NOW - timedelta(days=2),
            'Vừa xong': NOW, 'Hôm qua lúc 10:05': datetime(2026, 12, 27, 10, 5, 59, tzinfo=VN_TZ),
            '27 Tháng 5': datetime(2026, 5, 27, 23, 59, 59, tzinfo=VN_TZ),
            'Thứ Tư, 27 Tháng 5, 2026 lúc 07:23': datetime(2026, 5, 27, 7, 23, 59, tzinfo=VN_TZ),
            '30 Tháng 12 lúc 0:00': datetime(2025, 12, 30, 0, 0, 59, tzinfo=VN_TZ),
            '28 Tháng 12': NOW,
        }
        for label, expected in cases.items():
            got = parse_fb_time(label, NOW)
            self.assertLess(abs(got - expected), timedelta(minutes=1), label)
        for label in ['', None, 'Nguyễn Văn A', '31 Tháng 2', 'xin 5 phút']:
            self.assertIsNone(parse_fb_time(label, NOW), label)

    def test_post_identity(self):
        pid, url = post_identity('https://www.facebook.com/groups/9/posts/123/?__cft__[0]=abc', '9', 'x')
        self.assertEqual((pid, url), ('9_123', 'https://www.facebook.com/groups/9/posts/123/'))
        self.assertNotEqual(post_identity('', '9', 'bài một')[1], post_identity('', '9', 'bài hai')[1])
        self.assertEqual(post_identity('', '9', 'bài một'), post_identity('', '9', 'bài một'))

    def test_guest_session_is_not_logged_in(self):
        page = MagicMock(url='https://www.facebook.com/')
        page.context.cookies.return_value = [{'name': 'datr'}]
        crawler = FacebookPlaywrightCrawler(group_ids=['9'])
        self.assertFalse(crawler._is_logged_in(page))
        page.context.cookies.return_value = [{'name': 'c_user'}]
        self.assertTrue(crawler._is_logged_in(page))

    def test_lookback_drops_old_keeps_unknown_time(self):
        def post(text, posted_at):
            return {'text': text, 'author': '', 'posted_at': posted_at, 'url': 'u', 'id': 'i'}
        now = datetime.now(timezone.utc)
        same = 'Gia đình đang mắc kẹt do ngập lụt, cần hỗ trợ gấp lương thực, nước uống và thuyền để di chuyển người già, trẻ em. '
        posts = [post(same + 'SĐT 0900000001', now), post(same + 'SĐT 0900000002', None),
                 post('Bài rất cũ từ tháng trước', now - timedelta(days=30))]
        crawler = FacebookPlaywrightCrawler(group_ids=['9'], lookback_hours=6)
        with patch.object(crawler, '_visible_posts', return_value=posts), \
                patch.object(crawler, '_read_text', side_effect=lambda post: post['text']), \
                patch.object(crawler, '_extract_post_data', side_effect=lambda page, post, gid, text: post):
            items = crawler._parse_posts(None, '9')
            self.assertEqual(crawler._parse_posts(None, '9'), [])   # cuộn tiếp không đọc lại bài cũ
        self.assertEqual((len(items), crawler.skipped_old, crawler.unknown_time), (2, 1, 1))

    def test_no_group_is_an_error(self):
        with self.settings(FB_GROUP_IDS=[]), self.assertRaises(CrawlError):
            FacebookPlaywrightCrawler().fetch()


class CrawlEndpointTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(User.objects.create_user(username='crawl-admin', phone='crawl-admin', role='ADMIN'))
        CrawlSource.objects.create(kind='FACEBOOK', code='FACEBOOK', name='n', url='u', external_id='9')

    @patch('ai.crawlers.fb_playwright_crawler.FacebookPlaywrightCrawler.fetch', side_effect=CrawlError('Nhóm hỏng'))
    def test_failure_is_not_reported_as_success(self, fetch):
        response = self.client.post('/ai/crawl/facebook/', {}, format='json')
        self.assertEqual((response.status_code, response.data['error']), (502, 'Nhóm hỏng'))

    @patch('ai.sos_article_analysis.predict_article', side_effect=RuntimeError('offline'))
    def test_similar_templates_are_both_kept(self, predict):
        def item(n):
            text = f'Gia đình đang mắc kẹt do ngập lụt, cần thuyền gấp. Liên hệ 090000000{n}'
            result = CrawledItem('FACEBOOK', post_identity('', '9', text)[1], text, text)
            result.facebook_post_id = post_identity('', '9', text)[0]
            return result
        with patch('ai.crawlers.fb_playwright_crawler.FacebookPlaywrightCrawler.fetch', side_effect=lambda: [item(1), item(2)]):
            first = self.client.post('/ai/crawl/facebook/', {}, format='json').data['stats']
            second = self.client.post('/ai/crawl/facebook/', {}, format='json').data['stats']
        self.assertEqual((first['saved'], second['saved'], second['duplicates']), (2, 0, 2))
        self.assertEqual(CrawledArticle.objects.count(), 2)


STATS = {'crawled': 9, 'saved': 2, 'errors': 0, 'warnings': []}


class ScheduleTests(TestCase):
    URL = '/ai/crawl/schedule/'

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(User.objects.create_user(username='sch-admin', phone='sch-admin', role='ADMIN'))

    def job(self):
        return CrawlJob.objects.get(kind='NEWS')

    def set_interval(self, minutes):
        return self.client.patch(self.URL, {'interval_minutes': minutes}, format='json')

    def test_runs_only_when_due(self):
        with patch('ai.crawler_pipeline.run_crawl_pipeline', return_value=STATS) as crawl:
            self.assertFalse(crawl_jobs.run_due())
            self.assertEqual(self.set_interval(15).status_code, 200)
            self.assertTrue(crawl_jobs.run_due())
            self.assertFalse(crawl_jobs.run_due())
            job = self.job()
            self.assertEqual(job.next_run_at - job.last_started_at, timedelta(minutes=15))
            CrawlJob.objects.update(next_run_at=datetime.now(timezone.utc) - timedelta(hours=5))
            self.assertTrue(crawl_jobs.run_due())
            self.set_interval(0)
            self.assertFalse(crawl_jobs.run_due())
            self.assertEqual(crawl.call_count, 2)
        data = self.client.get(self.URL).data['news']
        self.assertEqual((data['last_ok'], data['last_saved'], data['running'], data['next_run_at']), (True, 2, False, None))

    def test_no_overlap_and_stale_lock_recovers(self):
        def nested():
            with patch('ai.crawler_pipeline.run_crawl_pipeline', return_value=STATS) as crawl:
                self.assertEqual(self.client.post('/ai/crawl/', {}, format='json').status_code, 409)
                CrawlJob.objects.update(interval_minutes=5, next_run_at=datetime.now(timezone.utc))
                self.assertFalse(crawl_jobs.run_due())
                crawl.assert_not_called()
            return STATS
        crawl_jobs.run_job('NEWS', nested)
        self.assertIsNone(self.job().running_since)
        CrawlJob.objects.update(running_since=datetime.now(timezone.utc) - timedelta(minutes=11))
        self.assertTrue(crawl_jobs._claim('NEWS'))

    def test_failure_is_recorded_and_lock_released(self):
        self.set_interval(5)
        with patch('ai.crawler_pipeline.run_crawl_pipeline', side_effect=CrawlError('Nguồn hỏng')), self.assertRaises(CrawlError):
            crawl_jobs.run_due()
        job = self.job()
        self.assertEqual((job.last_ok, job.last_message, job.running_since), (False, 'Nguồn hỏng', None))
        self.assertGreater(job.next_run_at, datetime.now(timezone.utc))

    def test_validation_overdue_and_permission(self):
        for bad in [1, -5, '5', True, None]:
            self.assertEqual(self.set_interval(bad).status_code, 400, bad)
        self.set_interval(5)
        CrawlJob.objects.update(next_run_at=datetime.now(timezone.utc) - timedelta(minutes=3))
        self.assertTrue(self.client.get(self.URL).data['news']['overdue'])
        self.client.force_authenticate(User.objects.create_user(username='sch-c', phone='sch-c', role='CITIZEN'))
        self.assertEqual(self.client.get(self.URL).status_code, 403)
