from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from django.utils import timezone
import logging

from .models import Mission, Resource, RescuerAnomalyLog
from .serializers import MissionSerializer, ResourceSerializer

logger = logging.getLogger(__name__)


# ─── MISSION ─────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def mission_list(request):
    """Danh sách nhiệm vụ, có thể lọc theo zone hoặc rescuer."""
    from .anomalies import reclaim_timed_out_missions
    reclaim_timed_out_missions()
    queryset = Mission.objects.select_related(
        'rescuer', 'rescuer__rescuer_profile', 'zone'
    ).order_by('-joined_at')
    zone_id = request.query_params.get('zone_id')
    rescuer_id = request.query_params.get('rescuer_id')
    s = request.query_params.get('status')
    active = request.query_params.get('active')
    if zone_id:
        queryset = queryset.filter(zone_id=zone_id)
    if rescuer_id:
        queryset = queryset.filter(rescuer_id=rescuer_id)
    if s:
        queryset = queryset.filter(status=s.upper())
    if active and active.lower() in ['1', 'true', 'yes']:
        queryset = queryset.filter(status__in=['PENDING_ACCEPTANCE', 'ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'])
    serializer = MissionSerializer(queryset, many=True)
    return Response({'count': len(serializer.data), 'results': serializer.data})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def mission_create(request):
    """Tạo / Mời tham gia hỗ trợ cứu hộ. Sau khi lưu, tính lại điểm ưu tiên của Zone."""
    serializer = MissionSerializer(data=request.data)
    if serializer.is_valid():
        mission = serializer.save()

        # ── Trigger tính lại điểm uu tiên khi Rescuer nhận nhiệm vụ ────────
        # Vì số người cứu hộ đang thực hiện thay đổi → điểm thiếu hụt giảm xuống
        if mission.zone_id:
            try:
                from ai.priority_scorer import run_priority_scoring
                result = run_priority_scoring(zone_ids=[str(mission.zone_id)])
                logger.info(
                    f"[AI Trigger] Mission mới cho Zone {mission.zone_id} → "
                    f"score: {result['scores']}"
                )
            except Exception as e:
                logger.error(f"[AI Trigger] Scoring thất bại sau mission create: {e}")
        # ─────────────────────────────────────────────────────────────────

        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET', 'PUT', 'PATCH'])
@permission_classes([IsAuthenticated])
def mission_detail(request, pk):
    """Chi tiết / Cập nhật nhiệm vụ."""
    try:
        mission = Mission.objects.select_related(
            'rescuer', 'rescuer__rescuer_profile', 'zone'
        ).get(pk=pk)
    except Mission.DoesNotExist:
        return Response({'error': 'Không tìm thấy nhiệm vụ.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        return Response(MissionSerializer(mission).data)

    serializer = MissionSerializer(mission, data=request.data, partial=True)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def mission_complete(request, pk):
    """Hoàn thành nhiệm vụ. Sau khi lưu, tính lại điểm ưu tiên của Zone."""
    try:
        mission = Mission.objects.select_related(
            'rescuer', 'rescuer__rescuer_profile', 'zone'
        ).get(pk=pk)
    except Mission.DoesNotExist:
        return Response({'error': 'Không tìm thấy nhiệm vụ.'}, status=status.HTTP_404_NOT_FOUND)

    mission.status = 'COMPLETED'
    mission.completed_at = timezone.now()
    mission.save(update_fields=['status', 'completed_at'])

    # ── Trigger tính lại điểm khi Rescuer hoàn thành nhiệm vụ ──────────
    # Vì Rescuer rời đi → zone có thể thiếu người hơn → điểm tăng lại
    if mission.zone_id:
        try:
            from ai.priority_scorer import run_priority_scoring
            run_priority_scoring(zone_ids=[str(mission.zone_id)])
            logger.info(f"[AI Trigger] Mission {pk} hoàn thành → tính lại Zone {mission.zone_id}")
        except Exception as e:
            logger.error(f"[AI Trigger] Scoring thất bại sau mission complete: {e}")
    # ─────────────────────────────────────────────────────────────────

    return Response(MissionSerializer(mission).data)


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def mission_leave(request, pk):
    """Rời khỏi / Hủy nhiệm vụ. Sau khi lưu, tính lại điểm ưu tiên của Zone."""
    try:
        mission = Mission.objects.get(pk=pk)
    except Mission.DoesNotExist:
        return Response({'error': 'Không tìm thấy nhiệm vụ.'}, status=status.HTTP_404_NOT_FOUND)

    mission.status = 'CANCELLED'
    mission.completed_at = timezone.now()
    mission.save(update_fields=['status', 'completed_at'])

    # ── Trigger tính lại điểm khi Rescuer rời đi ──────────
    # Vì Rescuer rời đi (thoát zone) → zone thiếu người → điểm tăng lại
    if mission.zone_id:
        try:
            from ai.priority_scorer import run_priority_scoring
            run_priority_scoring(zone_ids=[str(mission.zone_id)])
            logger.info(f"[AI Trigger] Mission {pk} bị hủy/rời → tính lại Zone {mission.zone_id}")
        except Exception as e:
            logger.error(f"[AI Trigger] Scoring thất bại sau mission leave: {e}")
    # ─────────────────────────────────────────────────────────────────

    return Response(MissionSerializer(mission).data)


# ─── RESOURCE ────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def resource_list(request):
    """Danh sách nguồn lực, có thể lọc theo rescuer hoặc is_available."""
    queryset = Resource.objects.select_related('rescuer').order_by('-created_at')
    rescuer_id = request.query_params.get('rescuer_id')
    available = request.query_params.get('is_available')
    if rescuer_id:
        queryset = queryset.filter(rescuer_id=rescuer_id)
    if available is not None:
        queryset = queryset.filter(is_available=available.lower() == 'true')
    serializer = ResourceSerializer(queryset, many=True)
    return Response({'count': len(serializer.data), 'results': serializer.data})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def resource_create(request):
    """Cập nhật khả năng hỗ trợ mới."""
    serializer = ResourceSerializer(data=request.data)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET', 'PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def resource_detail(request, pk):
    """Chi tiết / Cập nhật / Xóa nguồn lực."""
    try:
        resource = Resource.objects.get(pk=pk)
    except Resource.DoesNotExist:
        return Response({'error': 'Không tìm thấy nguồn lực.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        return Response(ResourceSerializer(resource).data)

    if request.method == 'PUT':
        serializer = ResourceSerializer(resource, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'DELETE':
        resource.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def mission_history(request, rescuer_id):
    """Lấy lịch sử nhiệm vụ của một Đội cứu trợ."""

    try:
        # Filter missions by rescuer
        missions = Mission.objects.select_related(
            'rescuer', 'rescuer__rescuer_profile', 'zone'
        ).filter(
            rescuer_id=rescuer_id
        ).order_by('-joined_at')

        # Serialize mission history
        serializer = MissionSerializer(missions, many=True)

        return Response({
            'status': 'success',
            'count': missions.count(),
            'results': serializer.data
        })

    except Exception as e:
        print(f"MISSION HISTORY ERROR: {str(e)}")
        return Response({
            'status': 'error',
            'message': str(e)
        }, status=500)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def anomaly_list(request):
    """Danh sách lịch sử và bằng chứng dấu hiệu cảnh báo cần xác minh cứu hộ (Admin/Operator)."""
    from rescue_operations.flow import admin as is_admin
    from .anomalies import reclaim_timed_out_missions

    if not is_admin(request.user):
        return Response({'error': 'Chỉ quản trị viên mới có quyền xem lịch sử bất thường.'}, status=403)

    reclaim_timed_out_missions()
    qs = RescuerAnomalyLog.objects.select_related('rescuer', 'rescuer__rescuer_profile', 'mission', 'resolved_by').order_by('-created_at')
    rescuer_id = request.query_params.get('rescuer_id')
    anomaly_type = request.query_params.get('anomaly_type')
    is_resolved = request.query_params.get('is_resolved')
    if rescuer_id:
        qs = qs.filter(rescuer_id=rescuer_id)
    if anomaly_type:
        qs = qs.filter(anomaly_type=anomaly_type.upper())
    if is_resolved is not None and is_resolved != '':
        qs = qs.filter(is_resolved=is_resolved.lower() in ['1', 'true', 'yes'])

    rows = []
    for item in qs[:200]:
        rp = getattr(item.rescuer, 'rescuer_profile', None)
        rows.append({
            'id': str(item.id),
            'rescuer_id': str(item.rescuer_id),
            'rescuer_name': item.rescuer.full_name if item.rescuer else '',
            'unit_name': rp.unit_name if rp else '',
            'mission_id': str(item.mission_id) if item.mission_id else None,
            'anomaly_type': item.anomaly_type,
            'anomaly_type_display': item.get_anomaly_type_display(),
            'severity': item.severity,
            'description': item.description,
            'evidence': item.evidence,
            'is_resolved': item.is_resolved,
            'resolved_by_name': item.resolved_by.full_name if item.resolved_by else None,
            'resolved_note': item.resolved_note,
            'resolved_at': item.resolved_at,
            'created_at': item.created_at,
        })
    return Response({'count': len(rows), 'results': rows})


@api_view(['PATCH', 'POST'])
@permission_classes([IsAuthenticated])
def anomaly_resolve(request, pk):
    """Admin xác minh và đánh dấu đã xử lý một dấu hiệu bất thường."""
    from django.shortcuts import get_object_or_404
    from rescue_operations.flow import admin as is_admin

    if not is_admin(request.user):
        return Response({'error': 'Chỉ quản trị viên mới có quyền xác minh bất thường.'}, status=403)

    item = get_object_or_404(RescuerAnomalyLog.objects.select_related('rescuer', 'mission', 'mission__zone'), pk=pk)
    was_resolved = item.is_resolved
    note = str(request.data.get('resolved_note', request.data.get('note', ''))).strip()[:1000]
    item.is_resolved = True
    item.resolved_by = request.user
    item.resolved_note = note
    item.resolved_at = timezone.now()
    item.save(update_fields=['is_resolved', 'resolved_by', 'resolved_note', 'resolved_at'])

    if not was_resolved and item.rescuer_id:
        from communications.models import Alert
        desc = item.description
        if note:
            desc = f"{desc}\nGhi chú của chỉ huy: {note}"
        Alert.objects.create(
            zone=item.mission.zone if item.mission_id and item.mission.zone_id else None,
            title=f"Nhắc nhở từ chỉ huy: {item.get_anomaly_type_display()}"[:255],
            description=desc,
            category='teams',
            severity='WARNING' if item.severity == 'HIGH' else 'INFO',
            source='AUTHORITY',
            message_type='BROADCAST',
            audience='RESCUER',
            recipient_user=item.rescuer,
            is_active=True,
        )

    return Response({
        'id': str(item.id),
        'is_resolved': item.is_resolved,
        'resolved_note': item.resolved_note,
        'resolved_at': item.resolved_at,
    })
