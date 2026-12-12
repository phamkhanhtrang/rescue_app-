from django.test import TestCase, Client
from django.utils import timezone
from datetime import timedelta
from .models import CrowdReport, CrowdReportVote
from .views import _auto_expire_stale_reports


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

