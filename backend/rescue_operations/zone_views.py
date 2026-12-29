"""API vùng sự cố: danh sách, tạo, sửa, xóa, đánh dấu đã đọc."""

from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from django.db import transaction
from django.db.models import Count
from django.shortcuts import get_object_or_404
from .models import Zone
from .serializers import ZoneSerializer, ZoneListSerializer


# ─── ZONE ────────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([AllowAny])
def zone_list(request):
    """Danh sách vùng sự cố, có thể lọc theo status và severity."""
    queryset = Zone.objects.annotate(_sos_count=Count('sos_signals')).order_by('-updated_at')
    s = request.query_params.get('status')
    sev = request.query_params.get('severity')
    if s:
        queryset = queryset.filter(status=s.upper())
    if sev:
        queryset = queryset.filter(severity=sev.upper())
    total = queryset.count()
    try:
        limit = min(max(int(request.query_params.get('limit', 0)), 0), 1000)
    except (TypeError, ValueError):
        limit = 0
    serializer = ZoneListSerializer(queryset[:limit] if limit else queryset, many=True)
    return Response({'count': total, 'results': serializer.data})


@api_view(['POST'])
@permission_classes([AllowAny])
def zone_create(request):
    from .flow import admin
    if not admin(request.user): return Response({'error': 'Chỉ admin được tạo vùng.'}, status=403)
    """Tạo vùng sự cố mới."""
    serializer = ZoneSerializer(data=request.data)
    if serializer.is_valid():
        with transaction.atomic():
            serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET', 'PUT', 'DELETE'])
@permission_classes([AllowAny])
def zone_detail(request, pk):
    from .flow import admin
    if request.method != 'GET' and not admin(request.user): return Response({'error': 'Chỉ admin được sửa vùng.'}, status=403)
    """Chi tiết / Cập nhật / Xóa một Zone."""
    try:
        zone = Zone.objects.get(pk=pk)
    except Zone.DoesNotExist:
        return Response({'error': 'Không tìm thấy vùng sự cố.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        return Response(ZoneSerializer(zone).data)

    if request.method == 'PUT':
        requested_status = str(request.data.get('status', '')).upper()
        if requested_status == 'RESOLVED':
            open_sos = zone.sos_signals.filter(
                status__in=['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'],
            ).exclude(verification_status='INCORRECT').exists()
            active_missions = zone.missions.filter(
                status__in=['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'],
            ).exists()
            if open_sos or active_missions:
                return Response({
                    'error': 'Chưa thể đóng vùng khi còn SOS chưa xử lý hoặc đội chưa hoàn thành nhiệm vụ.'
                }, status=status.HTTP_400_BAD_REQUEST)
        serializer = ZoneSerializer(zone, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'DELETE':
        if zone.alerts.exists():
            return Response({'error': 'Khu vực còn bản tin liên quan. Hãy giữ khu vực để bảo toàn phạm vi thông báo.'}, status=400)
        if zone.sos_signals.exists() or zone.missions.filter(
            status__in=['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'],
        ).exists():
            return Response({
                'error': 'Chỉ được xóa vùng trống và không còn nhiệm vụ đang hoạt động.'
            }, status=status.HTTP_400_BAD_REQUEST)
        zone.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(['GET'])
def zone_unread_count(request):
    from .flow import admin
    if not admin(request.user):
        return Response({'error': 'Chỉ admin được xem số khu vực chưa đọc.'}, status=403)
    return Response({'count': Zone.objects.filter(is_seen_by_admin=False).count()})


@api_view(['POST'])
def mark_zone_seen(request, pk):
    from .flow import admin
    if not admin(request.user):
        return Response({'error': 'Chỉ admin được đánh dấu khu vực đã đọc.'}, status=403)
    zones = Zone.objects.filter(pk=pk)
    if not zones.filter(is_seen_by_admin=False).update(is_seen_by_admin=True):
        get_object_or_404(zones.only('pk'))
    return Response({'is_seen_by_admin': True})
