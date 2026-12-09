"""Automatic anomaly detection, evidence logging, and timeout reclamation for rescue teams."""
import math
from datetime import timedelta
from django.conf import settings
from django.db import transaction
from django.utils import timezone

GPS_SPOOF_SPEED_KMH = 120.0
GPS_SPOOF_MIN_DISTANCE_KM = 0.5
WRONG_ZONE_COOLDOWN_MINUTES = 10
CONSECUTIVE_TIMEOUT_THRESHOLD = 3


def haversine_km(lat1, lng1, lat2, lng2):
    """Return great-circle distance in kilometers between two WGS84 coordinates."""
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        0.5
        - math.cos(d_lat) / 2.0
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * (1.0 - math.cos(d_lng)) / 2.0
    )
    return r * 2.0 * math.asin(math.sqrt(max(0.0, min(1.0, a))))


def check_gps_anomalies(profile, new_lat, new_lng, now=None):
    """Detect GPS spoofing (speed > 120 km/h) and wrong-zone operation during active missions."""
    from rescue_operations.models import Zone
    from .models import Mission, RescuerAnomalyLog

    now = now or timezone.now()
    new_lat_f = float(new_lat)
    new_lng_f = float(new_lng)
    active_mission = (
        Mission.objects.filter(
            rescuer=profile.user,
            status__in=['ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP'],
        )
        .select_related('zone')
        .first()
    )

    # 1. GPS Spoofing check
    if profile.current_lat is not None and profile.current_lng is not None and profile.location_updated_at:
        prev_lat_f = float(profile.current_lat)
        prev_lng_f = float(profile.current_lng)
        delta_seconds = (now - profile.location_updated_at).total_seconds()
        distance_km = haversine_km(prev_lat_f, prev_lng_f, new_lat_f, new_lng_f)

        if delta_seconds > 0 and distance_km > GPS_SPOOF_MIN_DISTANCE_KM:
            speed_kmh = distance_km / (delta_seconds / 3600.0)
            if speed_kmh > GPS_SPOOF_SPEED_KMH:
                RescuerAnomalyLog.objects.create(
                    rescuer=profile.user,
                    mission=active_mission,
                    anomaly_type='GPS_SPOOF',
                    severity='HIGH',
                    description=(
                        f'Phát hiện nhảy tọa độ bất thường: di chuyển {distance_km:.2f} km '
                        f'trong {int(delta_seconds)} giây (~{speed_kmh:.0f} km/h).'
                    ),
                    evidence={
                        'prev_lat': prev_lat_f,
                        'prev_lng': prev_lng_f,
                        'new_lat': new_lat_f,
                        'new_lng': new_lng_f,
                        'distance_km': round(distance_km, 3),
                        'delta_seconds': round(delta_seconds, 1),
                        'speed_kmh': round(speed_kmh, 1),
                        'threshold_kmh': GPS_SPOOF_SPEED_KMH,
                    },
                )

    # 2. Wrong-zone check when team is actively operating in a mission
    if active_mission and active_mission.status in ['ACTIVE', 'NEEDS_HELP'] and active_mission.zone_id:
        closest_zone = None
        min_dist_km = float('inf')
        for z in Zone.objects.filter(status__in=['ACTIVE', 'STABILIZING']):
            if z.location_lat is None or z.location_lng is None:
                continue
            d = haversine_km(new_lat_f, new_lng_f, float(z.location_lat), float(z.location_lng))
            if d < min_dist_km:
                min_dist_km = d
                closest_zone = z

        if closest_zone and closest_zone.pk != active_mission.zone_id:
            zone_radius_km = max(3.0, float(closest_zone.radius_meters or 0) / 1000.0)
            if min_dist_km <= zone_radius_km:
                cooldown_cutoff = now - timedelta(minutes=WRONG_ZONE_COOLDOWN_MINUTES)
                recent_exists = RescuerAnomalyLog.objects.filter(
                    rescuer=profile.user,
                    mission=active_mission,
                    anomaly_type='WRONG_ZONE',
                    is_resolved=False,
                    created_at__gte=cooldown_cutoff,
                ).exists()
                if not recent_exists:
                    assigned_zone = active_mission.zone
                    dist_assigned_km = (
                        haversine_km(
                            new_lat_f,
                            new_lng_f,
                            float(assigned_zone.location_lat),
                            float(assigned_zone.location_lng),
                        )
                        if assigned_zone and assigned_zone.location_lat is not None
                        else None
                    )
                    RescuerAnomalyLog.objects.create(
                        rescuer=profile.user,
                        mission=active_mission,
                        anomaly_type='WRONG_ZONE',
                        severity='MEDIUM',
                        description=(
                            f'Đội đang tác chiến tại vùng {closest_zone.name} '
                            f'nhưng nhiệm vụ được phân công tại {assigned_zone.name if assigned_zone else "N/A"}.'
                        ),
                        evidence={
                            'assigned_zone_id': str(active_mission.zone_id),
                            'assigned_zone_name': assigned_zone.name if assigned_zone else '',
                            'actual_zone_id': str(closest_zone.pk),
                            'actual_zone_name': closest_zone.name,
                            'distance_to_actual_km': round(min_dist_km, 2),
                            'distance_to_assigned_km': round(dist_assigned_km, 2) if dist_assigned_km is not None else None,
                            'lat': new_lat_f,
                            'lng': new_lng_f,
                        },
                    )


def log_abandoned_mission(mission, previous_status, reason):
    """Record an anomaly when a team abandons a mission they had already accepted."""
    from .models import RescuerAnomalyLog

    if not mission.rescuer_id or previous_status not in ['ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP']:
        return None
    severity = 'HIGH' if previous_status in ['ACTIVE', 'NEEDS_HELP'] else 'MEDIUM'
    zone_name = mission.zone.name if mission.zone else 'SOS đơn lẻ'
    return RescuerAnomalyLog.objects.create(
        rescuer=mission.rescuer,
        mission=mission,
        anomaly_type='ABANDONED_MISSION',
        severity=severity,
        description=f'Đội đã chấp nhận nhiệm vụ tại {zone_name} ({previous_status}) nhưng rút lui/bỏ ngang.',
        evidence={
            'previous_status': previous_status,
            'zone_id': str(mission.zone_id) if mission.zone_id else None,
            'zone_name': zone_name,
            'reason': reason,
        },
    )


def reclaim_timed_out_missions(timeout_seconds=None):
    """
    Auto-reclaim PENDING_ACCEPTANCE missions that exceeded the confirmation timeout,
    release assigned SOS signals for re-dispatch, and flag teams with 3 consecutive timeouts.
    """
    from rescue_operations.flow import OPEN, event
    from .models import Mission, MissionEvent, RescuerAnomalyLog

    if timeout_seconds is None:
        timeout_seconds = getattr(settings, 'MISSION_ACCEPTANCE_TIMEOUT_SECONDS', 300)
    now = timezone.now()
    cutoff = now - timedelta(seconds=timeout_seconds)

    if not Mission.objects.filter(status='PENDING_ACCEPTANCE', joined_at__lt=cutoff).exists():
        return 0

    reclaimed_count = 0
    with transaction.atomic():
        timed_out = list(
            Mission.objects.select_for_update(of=('self',))
            .filter(status='PENDING_ACCEPTANCE', joined_at__lt=cutoff)
            .select_related('rescuer', 'rescuer__rescuer_profile', 'zone')
        )
        for m in timed_out:
            for sos in m.assigned_sos.select_for_update().filter(status__in=OPEN):
                sos.assigned_mission = None
                sos.status = 'PENDING'
                sos.save(update_fields=['assigned_mission', 'status'])
                event(sos, 'HANDOVER', 'Hệ thống tự động thu hồi do đội cứu hộ quá hạn xác nhận.', None)

            m.status = 'CANCELLED'
            m.completed_at = now
            m.outcome_note = f'Tự động thu hồi do quá hạn xác nhận nhiệm vụ ({int(timeout_seconds)}s).'
            m.save(update_fields=['status', 'completed_at', 'outcome_note'])
            MissionEvent.objects.create(
                mission=m,
                message='Hệ thống: Tự động thu hồi nhiệm vụ do đội không phản hồi trong thời gian quy định.',
            )
            reclaimed_count += 1

            profile = getattr(m.rescuer, 'rescuer_profile', None) if m.rescuer else None
            if m.rescuer_id and (profile is None or profile.is_on_duty):
                waited_seconds = int((now - m.joined_at).total_seconds())
                zone_name = m.zone.name if m.zone else 'SOS đơn lẻ'
                RescuerAnomalyLog.objects.create(
                    rescuer=m.rescuer,
                    mission=m,
                    anomaly_type='ACCEPTANCE_TIMEOUT',
                    severity='LOW',
                    description=(
                        f'Đội đang bật trực nhưng không xác nhận nhiệm vụ tại {zone_name} '
                        f'sau {waited_seconds} giây.'
                    ),
                    evidence={
                        'zone_id': str(m.zone_id) if m.zone_id else None,
                        'zone_name': zone_name,
                        'waited_seconds': waited_seconds,
                        'timeout_seconds': int(timeout_seconds),
                        'is_on_duty': bool(profile.is_on_duty) if profile else True,
                    },
                )
                _check_consecutive_timeouts(m.rescuer)

    return reclaimed_count


def _check_consecutive_timeouts(rescuer):
    """Mark team as LOW_ACCEPTANCE if they have 3 consecutive ACCEPTANCE_TIMEOUTs."""
    from .models import Mission, RescuerAnomalyLog

    last_accepted = (
        Mission.objects.filter(
            rescuer=rescuer,
            status__in=['ACCEPTED', 'ON_MY_WAY', 'ACTIVE', 'NEEDS_HELP', 'COMPLETED'],
        )
        .order_by('-joined_at')
        .first()
    )
    timeout_qs = RescuerAnomalyLog.objects.filter(rescuer=rescuer, anomaly_type='ACCEPTANCE_TIMEOUT')
    low_qs = RescuerAnomalyLog.objects.filter(rescuer=rescuer, anomaly_type='LOW_ACCEPTANCE')

    if last_accepted:
        timeout_qs = timeout_qs.filter(created_at__gt=last_accepted.joined_at)
        low_qs = low_qs.filter(created_at__gt=last_accepted.joined_at)

    last_low = low_qs.order_by('-created_at').first()
    if last_low:
        timeout_qs = timeout_qs.filter(created_at__gt=last_low.created_at)

    streak = timeout_qs.count()
    if streak >= CONSECUTIVE_TIMEOUT_THRESHOLD:
        RescuerAnomalyLog.objects.create(
            rescuer=rescuer,
            mission=None,
            anomaly_type='LOW_ACCEPTANCE',
            severity='HIGH',
            description=(
                f'Đội bị đánh dấu ít xác nhận nhiệm vụ được giao '
                f'({streak} lần liên tiếp quá hạn không phản hồi).'
            ),
            evidence={
                'consecutive_timeouts': streak,
                'threshold': CONSECUTIVE_TIMEOUT_THRESHOLD,
            },
        )

