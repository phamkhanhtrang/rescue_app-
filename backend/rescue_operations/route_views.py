"""API tìm đường cho đội cứu hộ, né các điểm nguy hiểm."""
import logging

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from django.db.models import Q
from .field_report_rules import _auto_expire_stale_reports
from .models import SOSSignal, CrowdReport

logger = logging.getLogger(__name__)


@api_view(['POST'])
@permission_classes([AllowAny])
def get_rescue_route_api(request):
    from .pathfinding import get_rescue_route

    try:

        # =================================================
        # GET REQUEST DATA
        # =================================================

        start = request.data.get('start')
        target = request.data.get('target')

        if not start or not target:

            return Response({
                'status': 'error',
                'message': 'Missing start or target coordinates'
            }, status=400)

        # =================================================
        # VALIDATE STRUCTURE
        # =================================================

        if (
            'lat' not in start or
            'lng' not in start or
            'lat' not in target or
            'lng' not in target
        ):

            return Response({
                'status': 'error',
                'message': 'Invalid coordinate structure'
            }, status=400)

        # =================================================
        # PARSE COORDINATES
        # =================================================

        start_lat = float(start['lat'])
        start_lng = float(start['lng'])

        target_lat = float(target['lat'])
        target_lng = float(target['lng'])

        # =================================================
        # SPATIAL FILTERING
        # =================================================

        padding = 0.03

        min_lat = min(start_lat, target_lat) - padding
        max_lat = max(start_lat, target_lat) + padding

        min_lng = min(start_lng, target_lng) - padding
        max_lng = max(start_lng, target_lng) + padding

        # =================================================
        # LOAD HAZARDS
        # =================================================

        sos_hazards = SOSSignal.objects.filter(

            Q(note__icontains='ngập') |
            Q(note__icontains='lụt') |
            Q(note__icontains='sạt lở') |
            Q(note__icontains='cháy'),

            status__in=[
                'PENDING',
                'ACKNOWLEDGED',
                'IN_PROGRESS'
            ],

            location_lat__isnull=False,
            location_lng__isnull=False,

            # spatial filtering
            location_lat__gte=min_lat,
            location_lat__lte=max_lat,
            location_lng__gte=min_lng,
            location_lng__lte=max_lng

        ).only(
            'note',
            'location_lat',
            'location_lng'
        )[:500]

        # =================================================
        # BUILD HAZARD LIST
        # =================================================

        hazards_list = []

        for sos in sos_hazards:

            severity = calculate_severity(
                sos.note
            )

            hazards_list.append({

                'lat': float(sos.location_lat),

                'lng': float(sos.location_lng),

                'radius': 150,

                'severity': severity
            })

        # Tích hợp các Báo cáo hiện trường từ người dân (CrowdReport) còn hiệu lực vào dẫn đường OSRM
        _auto_expire_stale_reports()
        crowd_hazards = CrowdReport.objects.filter(
            is_hidden=False,
            status__in=['PENDING', 'VERIFIED', 'RECEDING'],
            location_lat__gte=min_lat,
            location_lat__lte=max_lat,
            location_lng__gte=min_lng,
            location_lng__lte=max_lng,
        )
        for cr in crowd_hazards:
            if cr.status == 'RECEDING':
                # Quy tắc 4: Nước đang rút (vẫn còn ngập nhẹ/bùn lầy) -> mức cảnh báo 2, không chặn cứng như ngập sâu
                cr_sev = 2
            elif cr.severity == 'CRITICAL' or cr.water_level_cm >= 70 or cr.hazard_type in ('FALLEN_TREE', 'LANDSLIDE', 'POWER_LINE', 'ROAD_BLOCKED'):
                cr_sev = 4
            elif cr.severity == 'HIGH' or cr.water_level_cm >= 40:
                cr_sev = 3
            else:
                cr_sev = 2

            # Rải dày các điểm chặn dọc theo toàn bộ đoạn đường sự cố (road_geometry) để OSRM né trọn vẹn cả đoạn đường
            geom = cr.road_geometry if isinstance(cr.road_geometry, list) and len(cr.road_geometry) >= 2 else None
            if geom:
                from .pathfinding import haversine_distance
                sampled_pts = []
                for idx in range(len(geom)):
                    pt = geom[idx]
                    if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                        p_lat, p_lng = float(pt[0]), float(pt[1])
                        sampled_pts.append((p_lat, p_lng))
                        if idx + 1 < len(geom):
                            nxt = geom[idx + 1]
                            if isinstance(nxt, (list, tuple)) and len(nxt) >= 2:
                                n_lat, n_lng = float(nxt[0]), float(nxt[1])
                                seg_d = haversine_distance(p_lat, p_lng, n_lat, n_lng)
                                if seg_d > 80:
                                    steps = min(6, int(seg_d // 75))
                                    for s_i in range(1, steps + 1):
                                        r_f = s_i / (steps + 1)
                                        sampled_pts.append((
                                            p_lat + (n_lat - p_lat) * r_f,
                                            p_lng + (n_lng - p_lng) * r_f,
                                        ))
                for s_lat, s_lng in sampled_pts[:15]:
                    hazards_list.append({
                        'lat': s_lat,
                        'lng': s_lng,
                        'radius': 95 if cr.is_verified else 80,
                        'severity': cr_sev,
                    })
            else:
                hazards_list.append({
                    'lat': float(cr.location_lat),
                    'lng': float(cr.location_lng),
                    'radius': 150 if cr.is_verified else 120,
                    'severity': cr_sev,
                })

        logger.info(
            f"Hazards loaded: {len(hazards_list)}"
        )

        # =================================================
        # RUN ROUTING
        # =================================================

        result = get_rescue_route(

            (start_lat, start_lng),

            (target_lat, target_lng),

            hazards_list
        )

        # =================================================
        # HANDLE ROUTING ERROR
        # =================================================

        if result['status'] == 'error':

            if result['message'] == 'No safe route found':

                return Response(
                    result,
                    status=404
                )

            return Response(
                result,
                status=500
            )

        # =================================================
        # EXTRACT WAYPOINTS & GOOGLE MAPS NAVIGATION URL
        # =================================================
        path = result.get('path', [])
        waypoints = []
        if len(path) > 3:
            step = len(path) // 3
            p1 = path[step]
            p2 = path[step * 2]
            waypoints = [
                {'latitude': p1['latitude'], 'longitude': p1['longitude']},
                {'latitude': p2['latitude'], 'longitude': p2['longitude']}
            ]

        waypoints_param = ''
        if waypoints:
            waypoints_param = '&waypoints=' + '|'.join(f"{wp['latitude']},{wp['longitude']}" for wp in waypoints)

        google_maps_url = (
            f"https://www.google.com/maps/dir/?api=1"
            f"&origin={start_lat},{start_lng}"
            f"&destination={target_lat},{target_lng}"
            f"{waypoints_param}&travelmode=driving"
        )

        return Response({
            'status': 'success',
            'path': result['path'],
            'steps': result.get('steps', []),
            'hazards': hazards_list[:40],
            'waypoints': waypoints,
            'google_maps_url': google_maps_url,
            'distance_meters': result['distance_meters'],
            'eta_seconds': result['eta_seconds'],
            'hazards_detected': len(hazards_list)
        })

    except ValueError:

        return Response({

            'status': 'error',

            'message': 'Invalid coordinate format'

        }, status=400)

    except Exception as e:

        logger.exception(
            f"ROUTING API ERROR: {str(e)}"
        )

        return Response({

            'status': 'error',

            'message': str(e)

        }, status=500)

def calculate_severity(note):

    note = (note or '').lower()

    if 'cháy lớn' in note:
        return 4

    if 'sạt lở' in note:
        return 4

    if 'ngập nặng' in note:
        return 3

    if 'ngập' in note:
        return 2

    return 1
