"""API danh sách tín hiệu SOS. Gửi, xem chi tiết và xử lý SOS nằm ở flow.py."""

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from django.db.models import Count, Q
from .models import SOSSignal
from .serializers import SOSSignalListSerializer


# ─── SOS SIGNAL ──────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([AllowAny])
def sos_list(request):
    """Danh sách tín hiệu SOS, có thể lọc theo status và signal_type."""
    from django.db.models import IntegerField, OuterRef, Subquery
    from django.db.models.functions import Coalesce
    include_images = request.query_params.get('include_images', '1').lower() not in ['0', 'false', 'no']
    from .flow import operator
    if not request.user.is_authenticated:
        return Response({'error': 'Cần đăng nhập hoặc mở yêu cầu bằng mã theo dõi riêng.'}, status=403)
    is_operator = operator(request.user)
    queryset = SOSSignal.objects.select_related(
        'citizen', 'zone', 'assigned_mission', 'assigned_mission__rescuer'
    ).order_by('-sent_at')
    if is_operator:
        fake_count_sq = SOSSignal.objects.filter(
            citizen_id=OuterRef('citizen_id'),
            verification_status='INCORRECT',
        ).values('citizen_id').annotate(c=Count('id')).values('c')[:1]
        queryset = queryset.annotate(
            _citizen_fake_sos_count=Coalesce(Subquery(fake_count_sq, output_field=IntegerField()), 0)
        )
    if include_images:
        queryset = queryset.prefetch_related('images')
    if not is_operator:
        queryset = queryset.filter(citizen=request.user)
    s = request.query_params.get('status')
    t = request.query_params.get('signal_type')
    z = request.query_params.get('zone') or request.query_params.get('zone_id')
    c = request.query_params.get('citizen')
    tier = request.query_params.get('trust_tier')
    need_review = request.query_params.get('need_review')
    if s:
        queryset = queryset.filter(status=s.upper())
    if t:
        queryset = queryset.filter(signal_type=t.upper())
    if z:
        queryset = queryset.filter(zone_id=z)
    if c:
        queryset = queryset.filter(citizen_id=c)
    if tier:
        queryset = queryset.filter(trust_tier=tier.upper())
    if need_review in ('1', 'true', 'True'):
        queryset = queryset.filter(
            Q(verification_method__in=['', 'AUTO']) | Q(verification_method__isnull=True),
            verification_status__in=['UNVERIFIED', 'CHECKING'],
            status__in=['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'],
        )
    total = queryset.count()
    try:
        limit = min(max(int(request.query_params.get('limit', 0)), 0), 1000)
    except (TypeError, ValueError):
        limit = 0
    serializer = SOSSignalListSerializer(
        queryset[:limit] if limit else queryset,
        many=True,
        context={'include_images': include_images, 'show_fake_warning': is_operator},
    )
    return Response({'count': total, 'results': serializer.data})
