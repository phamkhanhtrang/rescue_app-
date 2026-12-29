from django.test import TestCase, Client
from django.utils import timezone
from datetime import timedelta
from .models import CrowdReport, CrowdReportVote
from .field_report_rules import _auto_expire_stale_reports


class RoadReportNotificationTests(TestCase):
    def test_admin_receives_new_and_merged_citizen_reports(self):
        from unittest.mock import patch

        from rest_framework.test import APIClient
        from accounts.models import User
        from communications.models import Notification

        citizen = User.objects.create_user(username='road-citizen', phone='10001', role='CITIZEN', full_name='Citizen One')
        second = User.objects.create_user(username='road-citizen-2', phone='10006', role='CITIZEN', full_name='Citizen Two')
        admin = User.objects.create_user(username='road-admin', phone='10002', role='ADMIN')
        client = APIClient()
        list_path = '/communications/notifications/'
        count_path = list_path + 'unread-count/'
        create_path = '/rescue_operations/field-reports/create/'
        payload = {
            'hazard_type': 'FLOOD',
            'water_level_cm': 60,
            'location_lat': 16.06,
            'location_lng': 108.22,
            'address': 'Ham Nghi',
            'description': 'First flooded segment report',
        }
        segment = {
            'center_lat': 16.06,
            'center_lng': 108.22,
            'end_lat': 16.061,
            'end_lng': 108.22,
            'road_geometry': [[16.06, 108.22], [16.061, 108.22]],
            'segment_length_m': 110,
        }

        client.force_authenticate(citizen)
        with patch('rescue_operations.pathfinding.extract_road_segment', return_value=segment), \
             patch('rescue_operations.pathfinding.min_distance_to_road_segment', return_value=10):
            first = client.post(create_path, payload)
            self.assertEqual(first.status_code, 201, first.data)

            client.force_authenticate(None)
            self.assertEqual(client.post(create_path, payload).status_code, 401)

            client.force_authenticate(second)
            merged = client.post(create_path, {
                **payload, 'description': 'Second flooded segment report',
            })
            self.assertEqual(merged.status_code, 200, merged.data)
            self.assertTrue(merged.data['corroborated'])
            self.assertEqual(merged.data['id'], first.data['id'])

        self.assertEqual(Notification.objects.count(), 2)
        latest = Notification.objects.first()
        read_path = f'{list_path}{latest.pk}/read/'

        client.force_authenticate(citizen)
        self.assertEqual(client.get(list_path).status_code, 403)
        self.assertEqual(client.get(count_path).status_code, 403)
        self.assertEqual(client.post(read_path).status_code, 403)

        client.force_authenticate(admin)
        feed = client.get(list_path).data['results']
        self.assertEqual([str(item['report_id']) for item in feed], [first.data['id']] * 2)
        self.assertIn('Citizen Two', feed[0]['message'])
        self.assertIn('Second flooded segment report', feed[0]['message'])
        self.assertIn('60 cm', feed[0]['message'])
        self.assertIn('First flooded segment report', feed[1]['message'])
        self.assertIsNotNone(latest.crowd_report_vote_id)
        self.assertEqual(client.get(count_path).data['count'], 2)
        self.assertEqual(client.get(count_path).data['latest_id'], latest.pk)

        for _ in range(2):
            self.assertEqual(client.post(read_path).data, {'is_read': True})
        self.assertEqual(client.get(count_path).data['count'], 1)
        latest.refresh_from_db()
        self.assertTrue(latest.is_read)


    def test_admin_receives_road_report_vote_notifications(self):
        from rest_framework.test import APIClient
        from accounts.models import User
        from communications.models import Notification

        citizen = User.objects.create_user(
            username='vote-citizen', phone='10003', role='CITIZEN', full_name='Citizen Voter',
        )
        rescuer = User.objects.create_user(
            username='vote-rescuer', phone='10004', role='RESCUER', full_name='Rescuer Voter',
        )
        second = User.objects.create_user(
            username='vote-citizen-2', phone='10007', role='CITIZEN', full_name='Second Voter',
        )
        admin = User.objects.create_user(username='vote-admin', phone='10005', role='ADMIN')
        report = CrowdReport.objects.create(
            address='Ham Nghi', hazard_type='FLOOD', location_lat=16.06, location_lng=108.22,
        )
        client = APIClient()
        vote_path = f'/rescue_operations/field-reports/{report.pk}/vote/'
        list_path = '/communications/notifications/'

        self.assertEqual(client.post(vote_path, {'verdict': 'FALSE_REPORT'}).status_code, 401)

        for voter, submitted_verdict, saved_verdict in (
            (citizen, 'WATER_RECEDING', 'RECEDING'),
            (rescuer, 'ROAD_CLEARED', 'CLEARED'),
            (second, 'FALSE_REPORT', 'FALSE_REPORT'),
        ):
            with self.subTest(verdict=submitted_verdict):
                client.force_authenticate(voter)
                response = client.post(vote_path, {
                    'verdict': submitted_verdict,
                    'note': f'Observation for {submitted_verdict}',
                    'water_level_cm': 23,
                })
                self.assertEqual(response.status_code, 201, response.data)
                vote = CrowdReportVote.objects.get(pk=response.data['latest_vote']['id'])
                self.assertEqual(vote.verdict, saved_verdict)
                notification = Notification.objects.get(crowd_report_vote=vote)
                self.assertEqual(notification.crowd_report_id, report.pk)
                self.assertFalse(notification.is_read)
                self.assertIn(vote.get_verdict_display(), notification.title)
                self.assertIn(voter.full_name, notification.message)
                self.assertIn(f'Observation for {submitted_verdict}', notification.message)
                self.assertIn('Ham Nghi', notification.message)
                self.assertIn('23 cm', notification.message)

        self.assertEqual(Notification.objects.count(), 3)
        client.force_authenticate(citizen)
        self.assertEqual(client.post(vote_path, {'verdict': 'INVALID'}).status_code, 400)

        client.force_authenticate(admin)
        self.assertEqual(client.post(vote_path, {'verdict': 'CONFIRM_DANGER'}).status_code, 201)
        self.assertEqual(client.post(vote_path, {'verdict': 'HIDE'}).status_code, 200)
        self.assertEqual(Notification.objects.count(), 3)

        feed = client.get(list_path).data['results']
        self.assertEqual([entry['report_id'] for entry in feed], [report.pk] * 3)
        self.assertEqual(client.get(list_path + 'unread-count/').data['count'], 3)
        target_id = feed[0]['id']
        self.assertEqual(client.post(f'{list_path}{target_id}/read/').data, {'is_read': True})
        self.assertEqual(client.get(list_path + 'unread-count/').data['count'], 2)


class ZoneNotificationTests(TestCase):
    def setUp(self):
        from accounts.models import User
        from rest_framework.test import APIClient

        self.admin = User.objects.create_user(username='zone-admin', phone='20001', role='ADMIN')
        self.rescuer = User.objects.create_user(username='zone-rescuer', phone='20002', role='RESCUER')
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.list_path = '/communications/notifications/'

    def test_zone_created_through_admin_api_is_listed(self):
        from communications.models import Notification

        created = self.client.post('/rescue_operations/zones/create/', {
            'name': 'Zone from web', 'location_lat': 16, 'location_lng': 108,
        })
        self.assertEqual(created.status_code, 201, created.data)
        notice = Notification.objects.get(zone_id=created.data['id'])
        self.assertEqual(notice.title, 'Khu vực mới: Zone from web')
        self.assertFalse(notice.is_read)

        zone_url = f"/rescue_operations/zones/{created.data['id']}/"
        edited = self.client.put(zone_url, {'name': 'Renamed zone'})
        self.assertEqual(edited.status_code, 200, edited.data)
        self.assertEqual(Notification.objects.filter(zone_id=created.data['id']).count(), 1)
        feed = self.client.get(self.list_path).data['results']
        self.assertEqual(str(feed[0]['zone_id']), created.data['id'])
        self.assertIsNone(feed[0]['report_id'])
        self.assertEqual(self.client.post(f'{self.list_path}{notice.pk}/read/').status_code, 200)
        self.assertEqual(self.client.get(self.list_path + 'unread-count/').data['count'], 0)

    def test_ai_created_zone_also_sends_notification(self):
        from unittest.mock import patch
        from ai.clustering import run_clustering
        from communications.models import Notification
        from .models import SOSSignal

        signals = [
            SOSSignal.objects.create(location_lat=16 + offset, location_lng=108)
            for offset in (0, 0.0001)
        ]
        with patch('ai.clustering._auto_zone_name', return_value='AI fixture zone'):
            stats = run_clustering()
        self.assertEqual(stats['zones_created'], 1)
        notice = Notification.objects.get(zone_id=stats['zone_ids'][0])
        self.assertEqual(notice.title, 'Khu vực mới: AI fixture zone')
        for sos in signals:
            sos.refresh_from_db()
            self.assertEqual(sos.zone_id, notice.zone_id)

    def test_rescuer_resolving_final_sos_sends_one_success_notification(self):
        from communications.models import Notification
        from reporting.models import Mission
        from .flow import recount
        from .models import SOSSignal, Zone

        zone = Zone.objects.create(name='Rescue fixture zone', location_lat=16, location_lng=108)
        mission = Mission.objects.create(zone=zone, rescuer=self.rescuer, status='ACTIVE')
        signals = [
            SOSSignal.objects.create(
                zone=zone, assigned_mission=mission, status='IN_PROGRESS', location_lat=16, location_lng=108,
            )
            for _ in range(2)
        ]

        self.client.force_authenticate(self.rescuer)
        path = f'/reporting/missions/{mission.pk}/'
        for index, sos in enumerate(signals):
            response = self.client.post(path, {
                'action': 'resolve_sos', 'sos_id': str(sos.pk), 'message': 'People reached safety',
            })
            self.assertEqual(response.status_code, 200, response.data)
            zone.refresh_from_db()
            self.assertEqual(zone.status, 'ACTIVE' if index == 0 else 'RESOLVED')
            self.assertEqual(Notification.objects.filter(zone=zone).count(), index + 1)

        recount(zone.pk)
        self.assertEqual(Notification.objects.filter(zone=zone).count(), 2)
        notice = Notification.objects.filter(zone=zone).first()
        self.assertEqual(notice.title, 'Khu vực đã giải quyết: Rescue fixture zone')
        self.assertIn('2 SOS', notice.message)
        self.assertFalse(notice.is_read)

    def test_cancelling_all_sos_does_not_send_rescue_success(self):
        from communications.models import Notification
        from .models import SOSSignal, Zone

        zone = Zone.objects.create(name='Cancellation fixture zone', location_lat=16, location_lng=108)
        sos = SOSSignal.objects.create(zone=zone, location_lat=16, location_lng=108)
        sos.status = 'CANCELLED'
        sos.save(update_fields=['status'])

        zone.refresh_from_db()
        self.assertEqual(zone.status, 'RESOLVED')
        self.assertEqual(Notification.objects.filter(zone=zone).count(), 1)


class RoadVoteUpgradeTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from accounts.models import User
        self.client = APIClient()
        self.citizen = User.objects.create_user(username='vote-citizen-1', phone='0900000101', role='CITIZEN', full_name='Nguyễn Văn A')
        self.citizen2 = User.objects.create_user(username='vote-citizen-2', phone='0900000102', role='CITIZEN', full_name='Trần Thị B')
        self.citizen3 = User.objects.create_user(username='vote-citizen-3', phone='0900000103', role='CITIZEN', full_name='Lê Văn C')
        self.citizen4 = User.objects.create_user(username='vote-citizen-4', phone='0900000104', role='CITIZEN', full_name='Phạm Thị D')
        self.admin = User.objects.create_user(username='vote-admin', phone='0900000199', role='ADMIN', full_name='Admin Test')

    def test_preview_road_segment_api(self):
        # Test preview road endpoint with lat/lng
        resp = self.client.get('/rescue_operations/field-reports/preview-road/?lat=16.0678&lng=108.2208')
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn('road_geometry', data)
        self.assertGreaterEqual(len(data['road_geometry']), 2)
        self.assertIn('center_lat', data)
        self.assertIn('center_lng', data)

        # Test preview road with start and end coordinates
        resp2 = self.client.get('/rescue_operations/field-reports/preview-road/?lat=16.0678&lng=108.2208&end_lat=16.0695&end_lng=108.2225')
        self.assertEqual(resp2.status_code, 200)
        self.assertGreaterEqual(len(resp2.json()['road_geometry']), 2)

    def test_create_and_vote_require_authentication(self):
        rep = CrowdReport.objects.create(
            reporter_name='Dân',
            hazard_type='FLOOD',
            location_lat=16.0678,
            location_lng=108.2208,
        )
        resp_create = self.client.post('/rescue_operations/field-reports/create/', data={
            'hazard_type': 'FLOOD',
            'location_lat': 16.0678,
            'location_lng': 108.2208,
        })
        self.assertEqual(resp_create.status_code, 401)

        resp_vote = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'CONFIRM_DANGER',
        })
        self.assertEqual(resp_vote.status_code, 401)

    def test_field_report_create_point_vs_segment_and_ttl(self):
        self.client.force_authenticate(user=self.citizen)
        # 1. POINT mode: only 1 marker point, no road_geometry
        payload_point = {
            'report_scope': 'POINT',
            'hazard_type': 'FLOOD',
            'water_level_cm': 50,
            'passability': 'HIGH_CLEARANCE_ONLY',
            'location_lat': 16.0678,
            'location_lng': 108.2208,
            'address': 'Đường Hàm Nghi, Đà Nẵng',
            'description': 'Đoạn ngập sâu ngang gối',
        }
        resp = self.client.post('/rescue_operations/field-reports/create/', data=payload_point)
        self.assertEqual(resp.status_code, 201)
        data = resp.json()
        self.assertEqual(data['status'], 'PENDING')
        self.assertEqual(data['report_scope'], 'POINT')
        self.assertEqual(data['passability'], 'HIGH_CLEARANCE_ONLY')
        self.assertEqual(data['road_geometry'], [])
        self.assertIsNone(data['end_lat'])
        self.assertFalse(data['is_hidden'])
        self.assertIsNotNone(data['expires_at'])
        self.assertGreater(data['remaining_minutes'], 0)

        # 2. SEGMENT mode: start and end coordinates -> road_geometry populated
        self.client.force_authenticate(user=self.citizen2)
        payload_seg = {
            'report_scope': 'SEGMENT',
            'hazard_type': 'ROAD_BLOCKED',
            'location_lat': 16.0544,
            'location_lng': 108.2022,
            'end_lat': 16.0560,
            'end_lng': 108.2040,
            'address': 'Đường Nguyễn Văn Linh, Đà Nẵng',
        }
        resp_seg = self.client.post('/rescue_operations/field-reports/create/', data=payload_seg)
        self.assertEqual(resp_seg.status_code, 201)
        seg_data = resp_seg.json()
        self.assertEqual(seg_data['report_scope'], 'SEGMENT')
        self.assertGreaterEqual(len(seg_data['road_geometry']), 2)

    def test_auto_expire_stale_reports(self):
        # Create a PENDING report that expired 4 hours ago
        rep = CrowdReport.objects.create(
            reporter_name='Người dân cũ',
            hazard_type='FLOOD',
            location_lat=16.06,
            location_lng=108.22,
            status='PENDING',
            is_hidden=False,
            expires_at=timezone.now() - timedelta(minutes=10),
        )
        self.assertFalse(rep.is_hidden)

        # Run auto-expire check
        _auto_expire_stale_reports()
        rep.refresh_from_db()
        self.assertTrue(rep.is_hidden)
        self.assertEqual(rep.status, 'EXPIRED')

    def test_admin_hide_and_unhide(self):
        rep = CrowdReport.objects.create(
            reporter_name='Người dân',
            hazard_type='FLOOD',
            location_lat=16.0678,
            location_lng=108.2208,
            status='VERIFIED',
            is_verified=True,
            is_hidden=False,
            expires_at=timezone.now() + timedelta(hours=5),
        )

        self.client.force_authenticate(user=self.admin)
        # Admin sends HIDE
        resp_hide = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'HIDE',
        })
        self.assertEqual(resp_hide.status_code, 200)
        rep.refresh_from_db()
        self.assertTrue(rep.is_hidden)

        # Hidden reports should not be in default field_report_list
        list_resp = self.client.get('/rescue_operations/field-reports/')
        self.assertEqual(list_resp.status_code, 200)
        ids = [item['id'] for item in list_resp.json()['results']]
        self.assertNotIn(str(rep.id), ids)

        # Admin sends UNHIDE
        resp_unhide = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'UNHIDE',
        })
        self.assertEqual(resp_unhide.status_code, 200)
        rep.refresh_from_db()
        self.assertFalse(rep.is_hidden)

    def test_single_vote_per_account_with_status_change_and_majority(self):
        rep = CrowdReport.objects.create(
            reporter_name='Dân 1',
            hazard_type='FLOOD',
            location_lat=16.0678,
            location_lng=108.2208,
            status='VERIFIED',
            is_verified=True,
            is_hidden=False,
            expires_at=timezone.now() + timedelta(hours=6),
        )
        # 3 different citizens vote CONFIRM_DANGER
        for u in (self.citizen, self.citizen2, self.citizen3):
            self.client.force_authenticate(user=u)
            r = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
                'verdict': 'CONFIRM_DANGER',
            })
            self.assertEqual(r.status_code, 201)

        # Duplicate same verdict by citizen -> 409 Conflict
        self.client.force_authenticate(user=self.citizen)
        dup_resp = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'CONFIRM_DANGER',
        })
        self.assertEqual(dup_resp.status_code, 409)

        # Changing verdict by citizen (CONFIRM_DANGER -> RECEDING) -> 200 OK, still 1 active vote for citizen
        chg_resp = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'RECEDING',
        })
        self.assertEqual(chg_resp.status_code, 200)
        self.assertTrue(chg_resp.json()['updated_vote'])
        self.assertEqual(chg_resp.json()['total_votes'], 3)
        self.assertEqual(chg_resp.json()['my_active_vote'], 'RECEDING')

        # 1 single citizen4 voting CLEARED should NOT flip majority danger votes to CLEARED
        self.client.force_authenticate(user=self.citizen4)
        self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'CLEARED',
        })
        rep.refresh_from_db()
        self.assertNotEqual(rep.status, 'CLEARED')

    def test_vote_anti_spam_cooldown_direction_lock_and_max_changes(self):
        rep = CrowdReport.objects.create(
            reporter_name='Dân 1',
            hazard_type='FLOOD',
            location_lat=16.0678,
            location_lng=108.2208,
            status='VERIFIED',
            is_verified=True,
            is_hidden=False,
            expires_at=timezone.now() + timedelta(hours=6),
        )
        self.client.force_authenticate(user=self.citizen)
        r1 = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'CONFIRM_DANGER'})
        self.assertEqual(r1.status_code, 201)

        # Backdate vote by 3 minutes (past 2-min grace window, inside 5-min cooldown)
        v1 = CrowdReportVote.objects.get(report=rep, user=self.citizen, is_active_vote=True)
        CrowdReportVote.objects.filter(pk=v1.pk).update(voted_at=timezone.now() - timedelta(minutes=3))

        # Direction lock: cannot flip CONFIRM_DANGER -> FALSE_REPORT after 2 min -> 400
        r_flip = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'FALSE_REPORT'})
        self.assertEqual(r_flip.status_code, 400)

        # Cooldown: cannot change CONFIRM_DANGER -> RECEDING at 3 min -> 429
        r_cool = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'RECEDING'})
        self.assertEqual(r_cool.status_code, 429)

        # Backdate vote by 6 minutes (past 5-min cooldown) -> 1st change allowed
        CrowdReportVote.objects.filter(pk=v1.pk).update(voted_at=timezone.now() - timedelta(minutes=6))
        r_chg1 = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'RECEDING'})
        self.assertEqual(r_chg1.status_code, 200)

        # Backdate 2nd vote by 6 minutes -> 2nd change allowed
        v2 = CrowdReportVote.objects.get(report=rep, user=self.citizen, is_active_vote=True)
        CrowdReportVote.objects.filter(pk=v2.pk).update(voted_at=timezone.now() - timedelta(minutes=6))
        r_chg2 = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'CLEARED'})
        self.assertEqual(r_chg2.status_code, 200)

        # 3rd change -> blocked with 429 (max 2 changes per wave)
        v3 = CrowdReportVote.objects.get(report=rep, user=self.citizen, is_active_vote=True)
        CrowdReportVote.objects.filter(pk=v3.pk).update(voted_at=timezone.now() - timedelta(minutes=6))
        r_chg3 = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={'verdict': 'RECEDING'})
        self.assertEqual(r_chg3.status_code, 429)


def _ble_sos_hex(sos_id, people=4, elderly=True, injury=True, severity=3, lat=16.0544, lng=108.2022, minutes=0):
    """Dựng gói SOS 0xGP v2 (20 bytes) giống hệt app di động."""
    import struct
    from .ble_protocol import crc8
    demo = (people << 3) | (1 if elderly else 0) | (4 if injury else 0)
    body = b'GP' + bytes([0x21]) + struct.pack('>I', sos_id) + bytes([demo, severity]) \
        + struct.pack('>ff', lat, lng) + struct.pack('>H', minutes)
    return (body + bytes([crc8(body)])).hex().upper()


class BleOfflineSyncTests(TestCase):
    URL = '/rescue_operations/sos/bulk-offline-sync/'
    LEGACY_HEX = '47500001595C250341806F6D42D86788'  # v1 16 bytes, SOS_ID 88412, 4 người

    def setUp(self):
        from rest_framework.test import APIClient
        from accounts.models import User
        from .models import SOSSignal
        self.SOSSignal = SOSSignal
        self.client = APIClient()
        self.rescuer = User.objects.create_user(username='ble-rescuer', phone='0900000901', role='RESCUER')
        self.citizen = User.objects.create_user(username='ble-citizen', phone='0900000902', role='CITIZEN')

    def sync(self, packets, user=None):
        self.client.force_authenticate(user=user)
        return self.client.post(self.URL, data={'device_id': 'test-device', 'packets': packets}, format='json')

    def test_anonymous_relay_creates_pending_unverified_and_cannot_resolve(self):
        resp = self.sync([{'hex_packet': _ble_sos_hex(700001), 'rssi': -64, 'status': 'RESOLVED'}])
        self.assertEqual(resp.status_code, 200)
        item = resp.json()['synced_items'][0]
        self.assertEqual(item['action'], 'CREATED')
        self.assertEqual(item['status'], 'PENDING')
        self.assertTrue(item['resolve_ignored'])
        self.assertEqual(item['people_count'], 4)
        sos = self.SOSSignal.objects.get(id=item['sos_id'])
        self.assertEqual(sos.verification_status, 'UNVERIFIED')
        self.assertEqual(sos.location_source, 'BLE_OFFLINE')
        self.assertTrue(sos.note.startswith('Mức độ: '), sos.note)
        self.assertEqual(sos.supplies_needed['ble_sos_id'], 700001)
        self.assertAlmostEqual(float(sos.location_lat), 16.0544, places=4)

    def test_citizen_account_cannot_resolve(self):
        resp = self.sync([{'hex_packet': _ble_sos_hex(700002), 'status': 'RESOLVED'}], user=self.citizen)
        self.assertEqual(resp.json()['synced_items'][0]['status'], 'PENDING')

    def test_rescuer_resolves_existing_beacon_without_duplicating(self):
        self.sync([{'hex_packet': _ble_sos_hex(700003)}])
        resp = self.sync([{'hex_packet': _ble_sos_hex(700003, minutes=12), 'status': 'RESOLVED', 'note': 'Đã đưa lên ca-nô'}],
                         user=self.rescuer)
        item = resp.json()['synced_items'][0]
        self.assertEqual(item['action'], 'UPDATED')
        self.assertEqual(item['status'], 'RESOLVED')
        self.assertEqual(self.SOSSignal.objects.filter(location_source='BLE_OFFLINE').count(), 1)
        # Gói cũ tới sau không được mở lại SOS đã đóng.
        again = self.sync([{'hex_packet': _ble_sos_hex(700003)}])
        self.assertEqual(again.json()['synced_items'][0]['action'], 'UNCHANGED')
        self.assertEqual(again.json()['synced_items'][0]['status'], 'RESOLVED')

    def test_ids_sharing_a_prefix_are_distinct_beacons(self):
        resp = self.sync([{'hex_packet': _ble_sos_hex(123)}, {'hex_packet': _ble_sos_hex(1234)}])
        actions = [i['action'] for i in resp.json()['synced_items']]
        self.assertEqual(actions, ['CREATED', 'CREATED'])
        self.assertEqual(self.SOSSignal.objects.count(), 2)

    def test_corrupt_packets_are_rejected_without_blocking_valid_ones(self):
        good = _ble_sos_hex(700004)
        flipped = good[:-2] + ('00' if good[-2:] != '00' else '01')
        resp = self.sync([{'hex_packet': flipped}, {'hex_packet': 'ZZ'}, {'hex_packet': good}, 'not-a-dict'])
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data['synced_count'], 1)
        self.assertEqual([r['index'] for r in data['rejected']], [0, 1, 3])
        # Toàn gói hỏng vẫn trả 200 để máy khách xoá chúng khỏi hàng đợi.
        only_bad = self.sync([{'hex_packet': flipped}])
        self.assertEqual(only_bad.status_code, 200)
        self.assertEqual(only_bad.json()['synced_count'], 0)

    def test_legacy_16_byte_packet_still_accepted(self):
        resp = self.sync([{'hex_packet': self.LEGACY_HEX, 'status': 'RESOLVED'}], user=self.rescuer)
        item = resp.json()['synced_items'][0]
        self.assertEqual(item['ble_sos_id'], 88412)
        self.assertEqual(item['status'], 'RESOLVED')
        self.assertEqual(item['people_count'], 4)

    # Cặp khoá / ID này được kiểm tra cả ở FE-app/tests/ble-offline.cjs.
    SECRET = '00112233445566778899AABBCCDDEEFF'

    def _owned_hex(self, **kw):
        from .ble_protocol import sos_id_from_secret
        return _ble_sos_hex(sos_id_from_secret(self.SECRET), **kw)

    def test_owner_secret_cancels_sos_and_late_relays_do_not_reopen_it(self):
        packet = self._owned_hex()
        self.sync([{'hex_packet': packet}])
        item = self.sync([{'hex_packet': packet, 'status': 'CANCELLED', 'owner_secret': self.SECRET}]).json()['synced_items'][0]
        self.assertEqual((item['action'], item['status'], item['cancel_ignored']), ('CANCELLED', 'CANCELLED', False))
        self.assertTrue(self.SOSSignal.objects.get().events.filter(kind='CANCEL').exists())
        late = self.sync([{'hex_packet': packet}]).json()['synced_items'][0]
        self.assertEqual(late['status'], 'CANCELLED')

    def test_cancel_before_first_sync_blocks_later_relay(self):
        packet = self._owned_hex()
        self.sync([{'hex_packet': packet, 'status': 'CANCELLED', 'owner_secret': self.SECRET}])
        self.assertEqual(self.sync([{'hex_packet': packet}]).json()['synced_items'][0]['status'], 'CANCELLED')
        self.assertEqual(self.SOSSignal.objects.count(), 1)

    def test_owner_confirms_rescue_and_zone_on_map_closes(self):
        from .models import Zone
        packet = self._owned_hex()
        self.sync([{'hex_packet': packet}])
        zone = Zone.objects.create(name='Vùng thử', location_lat=16.05, location_lng=108.2, status='ACTIVE')
        self.SOSSignal.objects.update(zone=zone)
        fake = self.sync([{'hex_packet': packet, 'status': 'RESOLVED', 'owner_secret': 'F' * 32}]).json()['synced_items'][0]
        self.assertEqual((fake['status'], fake['resolve_ignored']), ('PENDING', True))
        item = self.sync([{'hex_packet': packet, 'status': 'RESOLVED', 'owner_secret': self.SECRET}]).json()['synced_items'][0]
        self.assertEqual((item['status'], item['resolve_ignored']), ('RESOLVED', False))
        self.assertTrue(self.SOSSignal.objects.get().events.filter(kind='RESOLVED').exists())
        zone.refresh_from_db()
        self.assertEqual((zone.status, zone.people_affected), ('RESOLVED', 0))

    def test_strangers_cannot_cancel(self):
        packet = self._owned_hex()
        unknown = self.sync([{'hex_packet': packet, 'status': 'CANCELLED', 'owner_secret': 'F' * 32}])
        self.assertEqual(len(unknown.json()['rejected']), 1)
        self.assertEqual(self.SOSSignal.objects.count(), 0)
        self.sync([{'hex_packet': packet}])
        for extra in ({}, {'owner_secret': 'F' * 32}, {'owner_secret': 'x'}):
            item = self.sync([{'hex_packet': packet, 'status': 'CANCELLED', **extra}], user=self.citizen).json()['synced_items'][0]
            self.assertEqual((item['status'], item['cancel_ignored']), ('PENDING', True))

    def test_logged_in_sender_can_cancel_without_secret(self):
        packet = _ble_sos_hex(700010)
        self.sync([{'hex_packet': packet, 'is_own_beacon': True}], user=self.citizen)
        item = self.sync([{'hex_packet': packet, 'status': 'CANCELLED'}], user=self.citizen).json()['synced_items'][0]
        self.assertEqual(item['status'], 'CANCELLED')

    def test_beacon_without_gps_is_kept_and_upgraded_as_better_positions_arrive(self):
        no_gps = _ble_sos_hex(700020, lat=0, lng=0)
        self.assertEqual(self.sync([{'hex_packet': no_gps, 'age_seconds': 60}]).json()['rejected'], [])
        sos = self.SOSSignal.objects.get()
        self.assertIsNone(sos.location_lat)
        self.assertEqual(sos.supplies_needed['ble_location'], 'UNKNOWN')

        # Các tác vụ AI không được hỏng vì SOS thiếu vị trí.
        from ai.clustering import run_clustering
        from ai.sos_verification import evaluate_sos
        run_clustering()
        evaluate_sos(sos.pk)
        from accounts.models import User
        self.client.force_authenticate(user=User.objects.create_user(username='ble-admin', phone='0900000903', role='ADMIN'))
        self.assertEqual(self.client.get('/rescue_operations/sos/').status_code, 200)

        self.sync([{'hex_packet': no_gps, 'age_seconds': 50, 'heard_lat': 16.06, 'heard_lng': 108.21}])
        sos.refresh_from_db()
        self.assertEqual((float(sos.location_lat), sos.supplies_needed['ble_location']), (16.06, 'NEARBY'))

        # Gói cũ hơn nhưng có GPS thật vẫn tốt hơn vị trí ước chừng.
        self.sync([{'hex_packet': _ble_sos_hex(700020), 'age_seconds': 3000}])
        sos.refresh_from_db()
        self.assertAlmostEqual(float(sos.location_lat), 16.0544, places=4)
        # Mất GPS sau đó không xóa vị trí đã biết.
        self.sync([{'hex_packet': no_gps, 'age_seconds': 0, 'heard_lat': 17, 'heard_lng': 108}])
        sos.refresh_from_db()
        self.assertAlmostEqual(float(sos.location_lat), 16.0544, places=4)
        self.assertEqual(sos.supplies_needed['ble_location'], 'GPS')

    def test_rescuer_resolves_beacon_without_gps(self):
        item = self.sync([{'hex_packet': _ble_sos_hex(700021, lat=0, lng=0), 'status': 'RESOLVED', 'heard_lat': 'x'}],
                         user=self.rescuer).json()['synced_items'][0]
        self.assertEqual((item['status'], item['lat']), ('RESOLVED', None))

    def test_late_relay_does_not_overwrite_newer_data(self):
        self.sync([{'hex_packet': _ble_sos_hex(700022, lat=16.07, people=5, minutes=30), 'age_seconds': 10}])
        self.sync([{'hex_packet': _ble_sos_hex(700022, lat=16.01, people=1, minutes=2), 'age_seconds': 1700,
                    'contact_phone': '0901234567'}])
        sos = self.SOSSignal.objects.get()
        self.assertAlmostEqual(float(sos.location_lat), 16.07, places=4)
        self.assertEqual((sos.people_count, sos.contact_phone), (5, '0901234567'))
        self.sync([{'hex_packet': _ble_sos_hex(700022, lat=16.08, people=6, minutes=31), 'age_seconds': 0}])
        sos.refresh_from_db()
        self.assertAlmostEqual(float(sos.location_lat), 16.08, places=4)
        self.assertEqual(sos.people_count, 6)

    def test_old_app_without_packet_age_falls_back_to_beacon_minutes(self):
        self.sync([{'hex_packet': _ble_sos_hex(700023, lat=16.07, minutes=30)}])
        self.sync([{'hex_packet': _ble_sos_hex(700023, lat=16.01, minutes=2)}])
        self.assertAlmostEqual(float(self.SOSSignal.objects.get().location_lat), 16.07, places=4)

    def test_sent_at_is_when_the_beacon_was_turned_on(self):
        from datetime import timedelta
        from django.utils import timezone
        self.sync([{'hex_packet': _ble_sos_hex(700024, minutes=30), 'age_seconds': 3600}])
        age = timezone.now() - self.SOSSignal.objects.get().sent_at
        self.assertLess(abs(age - timedelta(minutes=90)), timedelta(seconds=30))

    def test_sos_delivered_days_late_keeps_its_time_and_says_so(self):
        from datetime import timedelta
        from django.utils import timezone
        self.sync([{'hex_packet': _ble_sos_hex(700025), 'age_seconds': 4 * 86400},
                   {'hex_packet': _ble_sos_hex(700026), 'age_seconds': 60}])
        late, fresh = self.SOSSignal.objects.order_by('sent_at')
        self.assertLess(abs(timezone.now() - late.sent_at - timedelta(days=4)), timedelta(seconds=30))
        self.assertIn('Tin tới trễ', late.note)
        self.assertIn(f'{late.sent_at + timedelta(hours=7):%H:%M %d/%m/%Y}', late.note)
        self.assertNotIn('Tin tới trễ', fresh.note)

    def test_need_description_and_guest_name_are_saved_and_updated(self):
        packet = _ble_sos_hex(700030)
        self.sync([{'hex_packet': packet, 'age_seconds': 60}])
        sos = self.SOSSignal.objects.get()
        self.assertEqual(sos.emergency_type, 'Cứu nạn Ngoại tuyến BLE')
        # Máy chuyển tiếp nghe được thông tin kèm theo sau tin SOS.
        self.sync([{'hex_packet': packet, 'age_seconds': 30, 'emergency_type': 'MEDICAL',
                    'description': 'Kẹt trên gác', 'contact_name': 'Chị Lan'}])
        sos.refresh_from_db()
        self.assertEqual((sos.emergency_type, sos.contact_name), ('MEDICAL', 'Chị Lan'))
        self.assertIn('\nMô tả: Kẹt trên gác', sos.note)
        # Máy khác chưa nghe được mô tả thì không xóa; sửa mô tả thì thay, không cộng dồn.
        self.sync([{'hex_packet': packet, 'age_seconds': 20, 'emergency_type': 'x'}])
        self.sync([{'hex_packet': packet, 'age_seconds': 10, 'description': 'Đã lên mái\nnhà'}])
        # Tin cũ tới muộn không đè tin mới.
        self.sync([{'hex_packet': packet, 'age_seconds': 900, 'emergency_type': 'FOOD', 'description': 'Kẹt trên gác'}])
        sos.refresh_from_db()
        self.assertEqual(sos.emergency_type, 'MEDICAL')
        self.assertEqual(sos.note.count('Mô tả: '), 1)
        self.assertIn('Mô tả: Đã lên mái nhà', sos.note)

    def test_address_is_where_the_beacon_is_not_the_registered_home(self):
        from unittest.mock import patch
        self.citizen.full_name, self.citizen.address = 'Nguyễn Văn A', 'Nhà ở Huế'
        self.citizen.save()
        by_lat = lambda lat, lng: f'Nơi {float(lat):.2f}' if lat else ''
        with patch('rescue_operations.ble_views._reverse_geocode_address', side_effect=by_lat) as geocode:
            send = lambda lat, age: self.sync([{'hex_packet': _ble_sos_hex(700031, lat=lat), 'age_seconds': age,
                                                'citizen_id': str(self.citizen.pk)}])
            send(16.05, 60)
            sos = self.SOSSignal.objects.get()
            self.assertEqual((sos.address, sos.contact_name, sos.contact_phone, sos.citizen),
                             ('Nơi 16.05', 'Nguyễn Văn A', '0900000902', self.citizen))
            self.assertEqual(sos.supplies_needed['ble_home_address'], 'Nhà ở Huế')
            send(16.0501, 40)  # nhích vài mét: không tra lại
            self.assertEqual(geocode.call_count, 1)
            send(16.08, 20)
            sos.refresh_from_db()
            self.assertEqual(sos.address, 'Nơi 16.08')

    def test_empty_or_oversized_batch_is_rejected(self):
        self.assertEqual(self.sync([]).status_code, 400)
        self.assertEqual(self.sync([{'hex_packet': 'x'}] * 201).status_code, 400)


class BleVirtualRelayTests(TestCase):
    URL = '/rescue_operations/ble-grid/packets/'

    def setUp(self):
        from django.core.cache import cache
        from rest_framework.test import APIClient
        cache.clear()
        self.client = APIClient()

    def test_disabled_outside_debug(self):
        self.assertEqual(self.client.get(self.URL, {'device_id': 'a'}).status_code, 404)

    def test_packets_are_visible_to_other_devices_only(self):
        from django.test import override_settings
        hex_packet = _ble_sos_hex(800001)
        with override_settings(BLE_VIRTUAL_RELAY_ENABLED=True):
            resp = self.client.post(self.URL, {'device_id': 'phone-a', 'slot': 'sos', 'hex': hex_packet}, format='json')
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(self.client.get(self.URL, {'device_id': 'phone-a'}).json()['packets'], [])
            seen = self.client.get(self.URL, {'device_id': 'phone-b'}).json()['packets']
            self.assertEqual([p['hex'] for p in seen], [hex_packet])
            bad = self.client.post(self.URL, {'device_id': 'phone-a', 'slot': 'tx', 'hex': 'DEADBEEF'}, format='json')
            self.assertEqual(bad.status_code, 400)
            self.client.delete(self.URL, {'device_id': 'phone-a', 'slot': 'sos'}, format='json')
            self.assertEqual(self.client.get(self.URL, {'device_id': 'phone-b'}).json()['packets'], [])

