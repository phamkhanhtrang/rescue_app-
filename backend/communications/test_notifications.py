from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from communications.models import Alert
from reporting.models import Mission, Resource, SupportRequest
from rescue_operations.models import CrowdReport, SOSSignal, Zone

User = get_user_model()


class SystemActivityNotificationTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_notif', phone='0900000001', password='pw', role='ADMIN', full_name='Admin'
        )
        self.citizen = User.objects.create_user(
            username='citizen_notif', phone='0900000002', password='pw', role='CITIZEN', full_name='Nguyễn Văn A'
        )
        self.citizen2 = User.objects.create_user(
            username='citizen2_notif', phone='0900000003', password='pw', role='CITIZEN', full_name='Trần Thị B'
        )
        self.team1 = User.objects.create_user(
            username='team1_notif', phone='0900000004', password='pw', role='RESCUER', full_name='Đội 1'
        )
        self.team2 = User.objects.create_user(
            username='team2_notif', phone='0900000005', password='pw', role='RESCUER', full_name='Đội 2'
        )
        for team in (self.team1, self.team2):
            Resource.objects.create(
                rescuer=team,
                number_staff=4,
                vehicle_count=1,
                is_available=True,
                confirmed_at='2026-01-01T00:00:00Z',
            )
        self.zone = Zone.objects.create(
            name='Khu vực Hòa Vang',
            location_lat=16.05,
            location_lng=108.20,
            status='ACTIVE',
        )
        self.sos = SOSSignal.objects.create(
            citizen=self.citizen,
            zone=self.zone,
            contact_name='Nguyễn Văn A',
            contact_phone='0900000002',
            note='Ngập sâu cần hỗ trợ khẩn cấp ngay lập tức',
            location_lat=16.05,
            location_lng=108.20,
            status='PENDING',
        )

    def _client(self, user):
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def test_sos_verify_and_request_info_notify_citizen(self):
        admin_client = self._client(self.admin)
        res = admin_client.patch(
            f'/rescue_operations/sos/{self.sos.pk}/',
            {'action': 'request_info', 'message': 'Vui lòng gửi thêm ảnh mực nước.'},
            format='json',
        )
        self.assertEqual(res.status_code, 200, res.data)
        res = admin_client.patch(
            f'/rescue_operations/sos/{self.sos.pk}/',
            {'action': 'verify', 'verification_status': 'VERIFIED', 'message': 'Đã xác thực hợp lệ.'},
            format='json',
        )
        self.assertEqual(res.status_code, 200, res.data)

        alerts = list(Alert.objects.filter(recipient_user=self.citizen, category='sos_status').order_by('created_at'))
        self.assertEqual(len(alerts), 2)
        self.assertEqual(alerts[0].title, 'Yêu cầu bổ sung thông tin SOS')
        self.assertEqual(alerts[1].title, 'Yêu cầu SOS đã được xác minh')

        # API list marks them as is_personal=True
        citizen_client = self._client(self.citizen)
        feed = citizen_client.get('/communications/alerts/?is_active=true')
        self.assertEqual(feed.status_code, 200)
        self.assertTrue(all(item['is_personal'] is True for item in feed.data['results']))

    def test_mission_lifecycle_and_support_notify_citizen_and_rescuers(self):
        admin_client = self._client(self.admin)
        # Admin assigns mission to team1 for the SOS
        res = admin_client.post(
            '/reporting/missions/create/',
            {'zone': str(self.zone.pk), 'rescuer': str(self.team1.pk), 'sos_ids': [str(self.sos.pk)]},
            format='json',
        )
        self.assertEqual(res.status_code, 201, res.data)
        mission_id = res.data['id']

        self.assertTrue(
            Alert.objects.filter(recipient_user=self.team1, category='team_assigned', audience='RESCUER').exists()
        )
        self.assertTrue(
            Alert.objects.filter(
                recipient_user=self.citizen, category='sos_status', title='Đã gửi thông báo hỗ trợ cho SOS'
            ).exists()
        )

        # team1 accepts -> on_my_way -> active
        t1_client = self._client(self.team1)
        for _ in range(3):
            step = t1_client.patch(f'/reporting/missions/{mission_id}/', {'action': 'next'}, format='json')
            self.assertEqual(step.status_code, 200, step.data)

        citizen_titles = set(
            Alert.objects.filter(recipient_user=self.citizen, category='sos_status').values_list('title', flat=True)
        )
        self.assertIn('Đội cứu hộ đã xác nhận nhiệm vụ', citizen_titles)
        self.assertIn('Đội cứu hộ đang di chuyển tới bạn', citizen_titles)
        self.assertIn('Đội cứu hộ đã đến hiện trường', citizen_titles)

        # team1 requests support, team2 accepts, then team2 leaves
        sup_res = t1_client.patch(
            f'/reporting/missions/{mission_id}/',
            {'action': 'support', 'resource_type': 'Xuồng cứu hộ', 'quantity': 1, 'message': 'Nước chảy xiết'},
            format='json',
        )
        self.assertEqual(sup_res.status_code, 200, sup_res.data)
        support_req = SupportRequest.objects.get(mission_id=mission_id)

        t2_client = self._client(self.team2)
        acc_res = t2_client.post('/reporting/support/', {'id': str(support_req.pk)}, format='json')
        self.assertEqual(acc_res.status_code, 201, acc_res.data)
        sup_mission_id = acc_res.data['id']

        self.assertTrue(
            Alert.objects.filter(
                recipient_user=self.team1, category='support_update', title='Đã có đội nhận chi viện cho bạn'
            ).exists()
        )

        leave_res = t2_client.patch(
            f'/reporting/missions/{sup_mission_id}/',
            {'action': 'leave', 'message': 'Hỏng máy xuồng'},
            format='json',
        )
        self.assertEqual(leave_res.status_code, 200, leave_res.data)
        self.assertTrue(
            Alert.objects.filter(
                recipient_user=self.team1, category='support_update', title='Đội chi viện đã rút khỏi yêu cầu'
            ).exists()
        )

        # team1 resolves SOS
        resolve_res = t1_client.patch(
            f'/reporting/missions/{mission_id}/',
            {'action': 'resolve_sos', 'sos_id': str(self.sos.pk), 'message': 'Đã đưa người dân đến nơi an toàn'},
            format='json',
        )
        self.assertEqual(resolve_res.status_code, 200, resolve_res.data)
        self.assertTrue(
            Alert.objects.filter(
                recipient_user=self.citizen, category='sos_status', title='Yêu cầu SOS đã được xử lý'
            ).exists()
        )

    def test_field_report_vote_notifies_reporter(self):
        report = CrowdReport.objects.create(
            reporter=self.citizen,
            hazard_type='FLOOD',
            location_lat=16.05,
            location_lng=108.20,
            address='Đường Nguyễn Văn Linh',
            description='Ngập 50cm',
        )
        c2_client = self._client(self.citizen2)
        res = c2_client.post(
            f'/rescue_operations/field-reports/{report.pk}/vote/',
            {'verdict': 'CONFIRM_DANGER', 'note': 'Nước vẫn dâng'},
            format='json',
        )
        self.assertEqual(res.status_code, 201, res.data)
        self.assertTrue(
            Alert.objects.filter(recipient_user=self.citizen, category='vote_update').exists()
        )
        self.assertFalse(
            Alert.objects.filter(recipient_user=self.citizen2, category='vote_update').exists()
        )
