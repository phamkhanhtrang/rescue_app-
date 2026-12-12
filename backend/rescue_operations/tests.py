from django.test import TestCase, Client
from django.utils import timezone
from datetime import timedelta
from .models import CrowdReport, CrowdReportVote
from .views import _auto_expire_stale_reports


class RoadReportNotificationTests(TestCase):
    def test_admin_receives_new_and_merged_citizen_reports(self):
        from unittest.mock import patch

        from rest_framework.test import APIClient
        from accounts.models import User
        from communications.models import Notification

        citizen = User.objects.create_user(username='road-citizen', phone='10001', role='CITIZEN', full_name='Citizen One')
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
            merged = client.post(create_path, {
                **payload, 'reporter_name': 'Citizen Two', 'description': 'Second flooded segment report',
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
        admin = User.objects.create_user(username='vote-admin', phone='10005', role='ADMIN')
        report = CrowdReport.objects.create(
            address='Ham Nghi', hazard_type='FLOOD', location_lat=16.06, location_lng=108.22,
        )
        client = APIClient()
        vote_path = f'/rescue_operations/field-reports/{report.pk}/vote/'
        list_path = '/communications/notifications/'

        for voter, submitted_verdict, saved_verdict in (
            (citizen, 'WATER_RECEDING', 'RECEDING'),
            (rescuer, 'ROAD_CLEARED', 'CLEARED'),
            (None, 'FALSE_REPORT', 'FALSE_REPORT'),
        ):
            with self.subTest(verdict=submitted_verdict):
                client.force_authenticate(voter)
                response = client.post(vote_path, {
                    'verdict': submitted_verdict,
                    'voter_name': 'Guest Voter',
                    'voter_id': 'guest-notice-test',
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
                self.assertIn(voter.full_name if voter else 'Guest Voter', notification.message)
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
        self.client = Client()

    def test_preview_road_segment_api(self):
        # Test preview road endpoint with lat/lng
        resp = self.client.get('/rescue_operations/field-reports/preview-road/?lat=16.0678&lng=108.2208')
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn('road_geometry', data)
        self.assertGreaterEqual(len(data['road_geometry']), 2)
        self.assertIn('center_lat', data)
        self.assertIn('center_lng', data)

    def test_field_report_create_auto_road_and_ttl(self):
        # Create a report with single GPS coordinate and address
        payload = {
            'reporter_name': 'Nguyễn Văn A',
            'voter_id': 'dev_test_citizen_1',
            'hazard_type': 'FLOOD',
            'water_level_cm': 50,
            'location_lat': 16.0678,
            'location_lng': 108.2208,
            'address': 'Đường Hàm Nghi, Đà Nẵng',
            'description': 'Đoạn ngập sâu ngang gối',
        }
        resp = self.client.post('/rescue_operations/field-reports/create/', data=payload)
        self.assertEqual(resp.status_code, 201)
        data = resp.json()
        self.assertEqual(data['status'], 'PENDING')
        self.assertFalse(data['is_hidden'])
        self.assertIsNotNone(data['expires_at'])
        self.assertIsNotNone(data['remaining_minutes'])
        self.assertGreater(data['remaining_minutes'], 0)
        self.assertGreaterEqual(len(data['road_geometry']), 2)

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

        # Admin sends HIDE
        resp_hide = self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'HIDE',
            'voter_role': 'ADMIN',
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
            'voter_role': 'ADMIN',
        })
        self.assertEqual(resp_unhide.status_code, 200)
        rep.refresh_from_db()
        self.assertFalse(rep.is_hidden)

    def test_vote_deduplication_and_majority_logic(self):
        # Create a report with 3 danger votes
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
        # 3 different citizens vote danger
        for i in range(1, 4):
            self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
                'verdict': 'CONFIRM_DANGER',
                'voter_name': f'Dân {i}',
                'voter_id': f'dev_citizen_{i}',
            })
        rep.refresh_from_db()
        self.assertEqual(rep.status, 'VERIFIED')

        # 1 single citizen voting CLEARED should NOT flip 3 danger votes to CLEARED
        self.client.post(f'/rescue_operations/field-reports/{rep.id}/vote/', data={
            'verdict': 'CLEARED',
            'voter_name': 'Dân 99',
            'voter_id': 'dev_citizen_99',
        })
        rep.refresh_from_db()
        # 3 danger votes > 1 cleared vote -> should remain VERIFIED or not abruptly CLEARED
        self.assertNotEqual(rep.status, 'CLEARED')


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

