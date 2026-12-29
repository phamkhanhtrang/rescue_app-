"""API số liệu tổng quan cho Dashboard."""

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from django.db.models import Count
from .models import Zone, SOSSignal


# ─── DASHBOARD STATS ─────────────────────────────────────────

@api_view(['GET'])
@permission_classes([AllowAny])
def dashboard_stats(request):
    """Thống kê tổng quan cho Dashboard."""
    total_zones = Zone.objects.count()
    total_sos = SOSSignal.objects.count()

    severity_stats = Zone.objects.values('severity').annotate(count=Count('id'))
    open_severity_stats = Zone.objects.exclude(status='RESOLVED').values('severity').annotate(count=Count('id'))
    status_stats = Zone.objects.values('status').annotate(count=Count('id'))
    sos_status_stats = SOSSignal.objects.values('status').annotate(count=Count('id'))

    return Response({
        'summary': {
            'total_zones': total_zones,
            'total_sos': total_sos,
        },
        'zones_by_severity': {item['severity']: item['count'] for item in severity_stats},
        # Không tính vùng đã giải quyết, dùng cho các ô đếm trên web admin
        'open_zones_by_severity': {item['severity']: item['count'] for item in open_severity_stats},
        'zones_by_status': {item['status']: item['count'] for item in status_stats},
        'sos_by_status': {item['status']: item['count'] for item in sos_status_stats},
    })
