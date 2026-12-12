from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from ai.sos_verification import evaluate_sos
from communications.models import Alert
from rescue_operations.flow import Intake
from rescue_operations.models import CrowdReport, SOSEvent, SOSImage, SOSSignal, Zone

User = get_user_model()


class SOSVerificationTests(TestCase):
    def setUp(self):
        self.citizen = User.objects.create_user(
            username='citizen1',
            password='Password123!',
            full_name='Nguyễn Văn A',
            phone='0912345678',
            role='CITIZEN',
        )
        self.admin = User.objects.create_user(
            username='admin1',
            password='Password123!',
            full_name='Admin',
            phone='0988888888',
            role='ADMIN',
        )

    def test_intake_requires_valid_vn_phone(self):
        bad_missing = Intake(data={
            'location_lat': '16.0544000',
            'location_lng': '108.2022000',
            'emergency_type': 'RESCUE',
            'people_count': 2,
        })
        self.assertFalse(bad_missing.is_valid())
        self.assertIn('phone', bad_missing.errors)

        bad_format = Intake(data={
            'phone': '12345',
            'location_lat': '16.0544000',
            'location_lng': '108.2022000',
            'emergency_type': 'RESCUE',
            'people_count': 2,
        })
        self.assertFalse(bad_format.is_valid())
        self.assertIn('phone', bad_format.errors)

        bad_short_note = Intake(data={
            'phone': '0912345678',
            'location_lat': '16.0544000',
            'location_lng': '108.2022000',
            'emergency_type': 'RESCUE',
            'people_count': 2,
            'note': 'ngắn',
        })
        self.assertFalse(bad_short_note.is_valid())
        self.assertIn('note', bad_short_note.errors)

        ok = Intake(data={
            'phone': '+84 912-345-678',
            'location_lat': '16.0544000',
            'location_lng': '108.2022000',
            'emergency_type': 'RESCUE',
            'people_count': 2,
            'note': 'Nhà bị ngập sâu 1m có 2 người già mắc kẹt',
        })
        self.assertTrue(ok.is_valid(), ok.errors)
        self.assertEqual(ok.validated_data['phone'], '0912345678')

    def test_auto_rejected_test_note_and_fake_phone_and_implausible_location(self):
        zone = Zone.objects.create(
            name='Zone Test',
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
        )
        sos = SOSSignal.objects.create(
            citizen=self.citizen,
            zone=zone,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            emergency_type='RESCUE',
            people_count=2,
            contact_phone='0912345678',
            note='em test app thử thôi ạ',
        )
        res = evaluate_sos(sos.pk, neighbors=False)
        sos.refresh_from_db()
        self.assertEqual(res['tier'], 'AUTO_REJECTED')
        self.assertEqual(sos.trust_tier, 'AUTO_REJECTED')
        self.assertEqual(sos.verification_status, 'INCORRECT')
        self.assertEqual(sos.status, 'CANCELLED')
        self.assertIsNone(sos.zone_id)
        self.assertTrue(Alert.objects.filter(recipient_user=self.citizen).exists())

        sos_bad_loc = SOSSignal.objects.create(
            location_lat=Decimal('0.0000000'),
            location_lng=Decimal('0.0000000'),
            emergency_type='RESCUE',
            people_count=1,
            contact_phone='0900000000',
        )
        res2 = evaluate_sos(sos_bad_loc.pk, neighbors=False)
        flag_codes = {f['code'] for f in res2['flags']}
        self.assertIn('IMPLAUSIBLE_LOCATION', flag_codes)
        self.assertIn('FAKE_PHONE', flag_codes)
        self.assertEqual(res2['tier'], 'AUTO_REJECTED')

        sos_gibberish = SOSSignal.objects.create(
            citizen=self.citizen,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            emergency_type='RESCUE',
            people_count=1,
            contact_phone='0865946588',
            note='sjsjdjdjddjdjjjhhdhdjddjjdjdjdudud',
        )
        res3 = evaluate_sos(sos_gibberish.pk, neighbors=False)
        self.assertEqual(res3['tier'], 'AUTO_REJECTED')
        self.assertIn('GIBBERISH_NOTE', {f['code'] for f in res3['flags']})

        # Dưới 50 điểm do lịch sử từng báo sai (50 - 15 = 35 < 50) cũng bị AUTO_REJECTED + thông báo
        sos_low_score = SOSSignal.objects.create(
            citizen=self.citizen,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            location_source='MAP',
            emergency_type='RESCUE',
            people_count=1,
            contact_phone='0912345678',
            note='Nhà tôi đang bị ngập nước',
        )
        res4 = evaluate_sos(sos_low_score.pk, neighbors=False)
        sos_low_score.refresh_from_db()
        self.assertLess(res4['score'], 50)
        self.assertEqual(res4['tier'], 'AUTO_REJECTED')
        self.assertEqual(sos_low_score.verification_status, 'INCORRECT')

    def test_auto_verified_when_score_over_75(self):
        sos = SOSSignal.objects.create(
            citizen=self.citizen,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            location_source='GPS',
            emergency_type='RESCUE',
            people_count=3,
            contact_phone='0912345678',
            ai_analysis={
                'status': 'ok',
                'is_request': True,
                'request_score': 0.92,
                'needs': ['RESCUE'],
                'flags': [],
            },
        )
        SOSImage.objects.create(sos=sos)
        # 50 + 5 (GPS) + 10 (PHOTO) + 5 (KNOWN_ACCOUNT) + 10 (NOTE_CONSISTENT) = 80 > 75
        res = evaluate_sos(sos.pk, neighbors=False)
        sos.refresh_from_db()
        self.assertGreater(res['score'], 75)
        self.assertEqual(sos.trust_tier, 'AUTO_VERIFIED')
        self.assertEqual(sos.verification_status, 'VERIFIED')
        self.assertEqual(sos.verification_method, 'AUTO')
        self.assertTrue(SOSEvent.objects.filter(sos=sos, kind='AUTO_VERIFIED').exists())
        self.assertTrue(Alert.objects.filter(recipient_user=self.citizen, title__icontains='xác minh').exists())

    def test_need_review_between_50_and_75_and_human_lock(self):
        sos = SOSSignal.objects.create(
            citizen=self.citizen,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            location_source='GPS',
            emergency_type='RESCUE',
            people_count=2,
            contact_phone='0912345678',
            ai_analysis={'status': 'empty', 'flags': []},
        )
        # 50 + 5 (GPS) + 5 (KNOWN_ACCOUNT) = 60 -> NEED_REVIEW
        res = evaluate_sos(sos.pk, neighbors=False)
        sos.refresh_from_db()
        self.assertEqual(res['score'], 60)
        self.assertEqual(sos.trust_tier, 'NEED_REVIEW')
        self.assertEqual(sos.verification_status, 'UNVERIFIED')

        # Admin chốt thủ công -> không bị AUTO ghi đè dù thêm CrowdReport hay rescore
        client = APIClient()
        client.force_authenticate(user=self.admin)
        resp = client.post(reverse('sos-detail', args=[sos.pk]), {
            'action': 'verify',
            'verification_status': 'VERIFIED',
            'message': 'Admin đã gọi xác nhận.',
        }, format='json')
        self.assertEqual(resp.status_code, 200)
        sos.refresh_from_db()
        self.assertEqual(sos.verification_method, 'ADMIN')

        # Giả sử có PRIOR_INCORRECT hoặc tụt điểm vẫn giữ VERIFIED
        SOSSignal.objects.create(
            citizen=self.citizen,
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            emergency_type='RESCUE',
            people_count=1,
            contact_phone='0912345678',
            verification_status='INCORRECT',
        )
        evaluate_sos(sos.pk, neighbors=False)
        sos.refresh_from_db()
        self.assertEqual(sos.verification_status, 'VERIFIED')
        self.assertEqual(sos.verification_method, 'ADMIN')

    def test_neighbor_corroboration_upgrades_sos(self):
        sos1 = SOSSignal.objects.create(
            location_lat=Decimal('16.0544000'),
            location_lng=Decimal('108.2022000'),
            location_source='GPS',
            emergency_type='RESCUE',
            people_count=1,
            contact_phone='0911111111',
        )
        SOSImage.objects.create(sos=sos1)
        # Ban đầu: 50 + 5 + 10 = 65 -> NEED_REVIEW
        evaluate_sos(sos1.pk, neighbors=False)
        sos1.refresh_from_db()
        self.assertEqual(sos1.trust_tier, 'NEED_REVIEW')

        # Có thêm SOS độc lập thứ 2 trong 500m -> kích hoạt chấm lại sos1 (+15 -> 80 > 75)
        sos2 = SOSSignal.objects.create(
            location_lat=Decimal('16.0545000'),
            location_lng=Decimal('108.2023000'),
            location_source='GPS',
            emergency_type='RESCUE',
            people_count=2,
            contact_phone='0922222222',
        )
        evaluate_sos(sos2.pk, neighbors=True)
        sos1.refresh_from_db()
        self.assertEqual(sos1.trust_score, 80)
        self.assertEqual(sos1.trust_tier, 'AUTO_VERIFIED')
        self.assertEqual(sos1.verification_status, 'VERIFIED')

    def test_taxonomy_alignment_across_intake_model_and_assignment(self):
        from ai.assignment_recommender import _f_specialty
        from ai.sos_note_analysis import build_analysis

        # Intake bỏ FIRE
        fire_intake = Intake(data={
            'phone': '0912345678',
            'location_lat': '16.0544000',
            'location_lng': '108.2022000',
            'emergency_type': 'FIRE',
            'people_count': 1,
            'note': 'Cần hỗ trợ khẩn cấp tại khu vực này',
        })
        self.assertFalse(fire_intake.is_valid())
        self.assertIn('emergency_type', fire_intake.errors)

        # Model A EVACUATION khớp với SOS RESCUE; SUPPLY khớp với FOOD
        res_evac = build_analysis('cần sơ tán gấp', {'is_request': True, 'needs': ['EVACUATION']}, 'RESCUE', 2)
        self.assertNotIn('TYPE_MISMATCH', res_evac['flags'])

        res_food = build_analysis('xin gạo và nước uống', {'is_request': True, 'needs': ['SUPPLY']}, 'FOOD', 2)
        self.assertNotIn('TYPE_MISMATCH', res_food['flags'])

        # Assignment recommender khớp chuyên môn theo mã chuẩn
        s_log, _ = _f_specialty('LOGISTICS', 'FOOD')
        s_sr, _ = _f_specialty('SEARCH_RESCUE', 'RESCUE')
        s_med, _ = _f_specialty('MEDICAL', 'MEDICAL')
        self.assertEqual(s_log, 1.0)
        self.assertEqual(s_sr, 1.0)
        self.assertEqual(s_med, 1.0)
