from datetime import timedelta
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import RescuerProfile, User
from rescue_operations.models import SOSSignal, Zone
from reporting.anomalies import reclaim_timed_out_missions
from reporting.models import Mission, RescuerAnomalyLog, Resource


class RescuerAnomalyDetectionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_user(
            username='admin_anom',
            password='Password123!',
            full_name='Admin Test',
            phone='0901000001',
            role='ADMIN',
            is_active=True,
            is_staff=True,
        )
        self.rescuer = User.objects.create_user(
            username='rescuer_anom',
            password='Password123!',
            full_name='Rescuer Team A',
            phone='0901000002',
            role='RESCUER',
            is_active=True,
        )
        self.profile = RescuerProfile.objects.create(
            user=self.rescuer,
            unit_name='Đội A',
            specialty='SEARCH_RESCUE',
            is_on_duty=True,
            status='ACTIVE',
            current_lat='16.0544000',
            current_lng='108.2022000',
            location_updated_at=timezone.now() - timedelta(seconds=10),
        )
        Resource.objects.create(
            rescuer=self.rescuer,
            vehicle_type='Ca nô',
            is_available=True,
            number_staff=4,
            vehicle_count=1,
            confirmed_at=timezone.now(),
        )
        self.zone_a = Zone.objects.create(
            name='Vùng A',
            location_lat='16.0544000',
            location_lng='108.2022000',
            radius_meters=500,
            status='ACTIVE',
        )
        self.zone_b = Zone.objects.create(
            name='Vùng B',
            location_lat='16.1544000',
            location_lng='108.2022000',
            radius_meters=500,
            status='ACTIVE',
        )

    def test_gps_spoof_detected_on_unrealistic_speed(self):
        self.client.force_authenticate(user=self.rescuer)
        # Move ~11 km in ~10 seconds (> 3900 km/h)
        resp = self.client.patch(
            f'/accounts/rescuers/{self.rescuer.pk}/location/',
            {'current_lat': '16.1544000', 'current_lng': '108.2022000'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200)
        log = RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='GPS_SPOOF').first()
        self.assertIsNotNone(log)
        self.assertEqual(log.severity, 'HIGH')
        self.assertGreater(log.evidence['speed_kmh'], 120.0)

    def test_wrong_zone_detected_during_active_mission(self):
        Mission.objects.create(zone=self.zone_a, rescuer=self.rescuer, status='ACTIVE')
        # Set previous location close to Zone B so speed check won't trigger
        self.profile.current_lat = '16.1540000'
        self.profile.current_lng = '108.2020000'
        self.profile.location_updated_at = timezone.now() - timedelta(minutes=5)
        self.profile.save()

        self.client.force_authenticate(user=self.rescuer)
        resp = self.client.patch(
            f'/accounts/rescuers/{self.rescuer.pk}/location/',
            {'current_lat': '16.1544000', 'current_lng': '108.2022000'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200)
        log = RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='WRONG_ZONE').first()
        self.assertIsNotNone(log)
        self.assertEqual(log.evidence['actual_zone_name'], 'Vùng B')
        self.assertEqual(log.evidence['assigned_zone_name'], 'Vùng A')

    def test_abandoned_mission_logged_only_after_acceptance(self):
        self.client.force_authenticate(user=self.rescuer)

        # Decline while PENDING_ACCEPTANCE -> should NOT log ABANDONED_MISSION
        m_pending = Mission.objects.create(zone=self.zone_a, rescuer=self.rescuer, status='PENDING_ACCEPTANCE')
        resp = self.client.patch(
            f'/reporting/missions/{m_pending.pk}/',
            {'action': 'decline', 'message': 'Đang kẹt việc khác'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='ABANDONED_MISSION').exists())

        # Leave after ACCEPTED -> SHOULD log ABANDONED_MISSION
        m_accepted = Mission.objects.create(zone=self.zone_a, rescuer=self.rescuer, status='ON_MY_WAY')
        resp2 = self.client.patch(
            f'/reporting/missions/{m_accepted.pk}/',
            {'action': 'leave', 'message': 'Xe hỏng giữa đường'},
            format='json',
        )
        self.assertEqual(resp2.status_code, 200)
        log = RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='ABANDONED_MISSION').first()
        self.assertIsNotNone(log)
        self.assertEqual(log.evidence['previous_status'], 'ON_MY_WAY')

    def test_timeout_reclaim_and_low_acceptance_after_three_consecutive(self):
        for i in range(3):
            sos = SOSSignal.objects.create(
                zone=self.zone_a,
                location_lat='16.0544000',
                location_lng='108.2022000',
                status='ACKNOWLEDGED',
            )
            m = Mission.objects.create(zone=self.zone_a, rescuer=self.rescuer, status='PENDING_ACCEPTANCE')
            Mission.objects.filter(pk=m.pk).update(joined_at=timezone.now() - timedelta(minutes=10))
            sos.assigned_mission = m
            sos.save(update_fields=['assigned_mission'])

            reclaimed = reclaim_timed_out_missions(timeout_seconds=300)
            self.assertEqual(reclaimed, 1)

            m.refresh_from_db()
            sos.refresh_from_db()
            self.assertEqual(m.status, 'CANCELLED')
            self.assertIsNone(sos.assigned_mission)
            self.assertEqual(sos.status, 'PENDING')

        self.assertEqual(
            RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='ACCEPTANCE_TIMEOUT').count(),
            3,
        )
        low_log = RescuerAnomalyLog.objects.filter(rescuer=self.rescuer, anomaly_type='LOW_ACCEPTANCE').first()
        self.assertIsNotNone(low_log)
        self.assertEqual(low_log.severity, 'HIGH')
        self.assertEqual(low_log.evidence['consecutive_timeouts'], 3)

    def test_admin_can_list_and_resolve_anomalies(self):
        log = RescuerAnomalyLog.objects.create(
            rescuer=self.rescuer,
            anomaly_type='LOW_ACCEPTANCE',
            severity='HIGH',
            description='Test',
        )
        self.client.force_authenticate(user=self.admin)
        list_resp = self.client.get(f'/reporting/anomalies/?rescuer_id={self.rescuer.pk}')
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(list_resp.data['count'], 1)

        resolve_resp = self.client.patch(
            f'/reporting/anomalies/{log.pk}/resolve/',
            {'resolved_note': 'Đã liên hệ nhắc nhở đội trưởng'},
            format='json',
        )
        self.assertEqual(resolve_resp.status_code, 200)
        log.refresh_from_db()
        self.assertTrue(log.is_resolved)
        self.assertEqual(log.resolved_by_id, self.admin.pk)

        from communications.models import Alert
        alert = Alert.objects.filter(recipient_user=self.rescuer).first()
        self.assertIsNotNone(alert)
        self.assertEqual(alert.audience, 'RESCUER')
        self.assertEqual(alert.source, 'AUTHORITY')
        self.assertTrue(alert.is_active)

