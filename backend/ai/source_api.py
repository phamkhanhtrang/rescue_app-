"""API quản lý nguồn quét (RSS, nhóm Facebook) và nhập tay một bài cầu cứu."""

import re
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from rescue_operations.flow import admin
from .crawlers.base_crawler import CrawlError
from .crawlers.feed_reader import is_web_url, read_feed
from .crawlers.rss_crawler import RSSCrawler
from .models import CrawledArticle, CrawlSource

FACEBOOK_HOSTS = ('facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com')
# facebook.com/groups/<từ này> là trang chức năng của Facebook, không phải nhóm.
NOT_GROUPS = {'feed', 'discover', 'joins', 'search', 'create', 'notifications'}
TRACKING = re.compile(r'^(__cft__.*|__tn__|fbclid|mibextid|utm_.*|ref|rdid|share_url)$')


def _require_admin(request):
    if not admin(request.user):
        raise PermissionDenied('Không có quyền truy cập.')


def _text(request, field, limit):
    value = request.data.get(field)
    return value.strip()[:limit] if isinstance(value, str) else ''


def parse_group(link):
    """Lấy mã nhóm từ link nhóm hoặc từ chính mã số. Raise CrawlError nếu không phải nhóm."""
    link = link.strip()
    if re.fullmatch(r'\d{5,30}', link):
        return link
    if '://' not in link:
        link = 'https://' + link
    if is_web_url(link) and urlsplit(link).hostname.lower() in FACEBOOK_HOSTS:
        m = re.match(r'/groups/([\w.\-]{1,100})(?:/|$)', urlsplit(link).path, re.ASCII)
        if m and m[1].lower() not in NOT_GROUPS:
            return m[1]
    raise CrawlError('Không nhận ra link nhóm. Hãy mở nhóm trên trình duyệt rồi chép link dạng '
                     'facebook.com/groups/… (link chia sẻ rút gọn không dùng được).')


def source_code(name):
    """"Báo Đà Nẵng" → BAODANANG; dùng làm source_platform của bài."""
    ascii_name = unicodedata.normalize('NFD', name.replace('đ', 'd').replace('Đ', 'D')).encode('ascii', 'ignore').decode()
    code = re.sub(r'[^A-Z0-9]', '', ascii_name.upper())[:20] or 'OTHER'
    # FACEBOOK là luồng riêng: bài báo mang mã này sẽ lọt vào hàng đợi SOS.
    return 'FACEBOOKNEWS' if code == 'FACEBOOK' else code


def source_names():
    return dict(CrawlSource.objects.filter(kind='NEWS').values_list('code', 'name'))


def _describe(source):
    return {f: getattr(source, f) for f in ('id', 'kind', 'name', 'url', 'enabled', 'last_checked_at',
                                            'last_ok', 'last_message', 'last_found')}


def _preview(url):
    title, entries = read_feed(url)
    related = [e for e in entries if RSSCrawler().is_disaster_related(f"{e['title']} {e['summary']}")]
    return {'url': url, 'name': title[:100], 'total': len(entries), 'related': len(related),
            'samples': [e['title'] for e in (related or entries)[:3]]}


@api_view(['GET', 'POST'])
def sources(request):
    """GET: danh sách nguồn. POST {kind, url, name}: thêm nguồn (RSS phải đọc được mới cho lưu)."""
    _require_admin(request)
    if request.method == 'GET':
        return Response({'results': [_describe(s) for s in CrawlSource.objects.order_by('kind', 'name', 'id')]})

    kind, link, name = request.data.get('kind'), _text(request, 'url', 500), _text(request, 'name', 100)
    if kind not in ('NEWS', 'FACEBOOK') or not link:
        return Response({'error': 'Hãy dán link nguồn cần thêm.'}, status=400)
    try:
        if kind == 'FACEBOOK':
            group = parse_group(link)
            fields = {'url': f'https://www.facebook.com/groups/{group}', 'external_id': group,
                      'code': 'FACEBOOK', 'name': name or f'Nhóm {group}'}
        else:
            if not name:
                return Response({'error': 'Hãy nhập tên báo.'}, status=400)
            fields = {'url': link, 'code': source_code(name), 'name': name}
        if CrawlSource.objects.filter(url__iexact=fields['url']).exists():
            return Response({'error': 'Nguồn này đã có trong danh sách.'}, status=409)
        if kind == 'NEWS':
            _preview(link)
    except CrawlError as exc:
        return Response({'error': str(exc)}, status=400)
    return Response(_describe(CrawlSource.objects.create(kind=kind, **fields)), status=201)


@api_view(['POST'])
def preview(request):
    """Đọc thử một link RSS, không lưu gì."""
    _require_admin(request)
    link = _text(request, 'url', 500)
    if CrawlSource.objects.filter(url__iexact=link).exists():
        return Response({'error': 'Nguồn này đã có trong danh sách.'}, status=409)
    try:
        return Response(_preview(link))
    except CrawlError as exc:
        return Response({'error': str(exc)}, status=400)


@api_view(['PATCH', 'DELETE'])
def source_detail(request, pk):
    _require_admin(request)
    source = CrawlSource.objects.filter(pk=pk).first()
    if source is None:
        return Response({'error': 'Nguồn này không còn tồn tại.'}, status=404)
    if request.method == 'DELETE':
        source.delete()     # bài đã thu thập được giữ nguyên
        return Response({'message': 'Đã xóa nguồn.'})
    enabled = request.data.get('enabled')
    if not isinstance(enabled, bool):
        return Response({'error': 'enabled phải là true hoặc false.'}, status=400)
    source.enabled = enabled
    source.save(update_fields=['enabled'])
    return Response(_describe(source))


def clean_post_url(link, text):
    """(post_id, url) của bài nhập tay; bài trong nhóm dùng cùng định dạng với bài quét tự động."""
    from .crawlers.fb_playwright_crawler import post_identity
    parts = urlsplit(link)
    if parts.hostname.lower() in FACEBOOK_HOSTS:
        m = re.match(r'/groups/([\w.\-]+)/(?:posts|permalink)/\w+', parts.path)
        if m:
            return post_identity(parts.path, m[1], text)
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if not TRACKING.match(k)])
    return None, urlunsplit((parts.scheme, parts.netloc, parts.path, query, ''))


@api_view(['POST'])
def manual_post(request):
    """Nhập tay một bài cầu cứu {url, content, author?, phone?}; bài vào hàng chờ duyệt như bài quét được."""
    from .crawler_pipeline import store_facebook_item
    from .crawlers.fb_playwright_crawler import FacebookPlaywrightCrawler
    from .nlp.deduplicator import compute_hash
    _require_admin(request)
    link, content = _text(request, 'url', 2000), _text(request, 'content', 20001)
    if not is_web_url(link):
        return Response({'error': 'Hãy dán link bài viết, bắt đầu bằng https://.'}, status=400)
    if not 10 <= len(content) <= 20000:
        return Response({'error': 'Nội dung bài cần từ 10 đến 20.000 ký tự.'}, status=400)
    post_id, url = clean_post_url(link, content)
    item = FacebookPlaywrightCrawler()._build_item(
        {'text': content, 'author': _text(request, 'author', 150), 'url': url, 'id': post_id}, '')
    item.extracted_phone = _text(request, 'phone', 20) or item.extracted_phone

    same = CrawledArticle.objects.filter(source_url=url).first() or CrawledArticle.objects.filter(
        content_hash=compute_hash(item.raw_title, item.raw_content)).first()
    if same is None and post_id:
        same = CrawledArticle.objects.filter(facebook_post_id=post_id).first()
    if same:
        return Response({'error': 'Bài này đã có trong danh sách.', 'id': str(same.pk)}, status=409)
    article, analyzed = store_facebook_item(item)
    return Response({'id': str(article.pk), 'analyzed': analyzed}, status=201)
