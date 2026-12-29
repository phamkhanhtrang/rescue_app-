from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient
from accounts.models import User
from rescue_operations.models import SOSSignal, Zone
from reporting.models import Mission, Resource, SupportRequest


class RescueFlowTests(TestCase):
    def setUp(self):
        cache.clear()  # giới hạn 20 SOS/giờ không được cộng dồn giữa các test
        self.client = APIClient()
        self.admin = User.objects.create_user(username='admin', phone='100', role='ADMIN')
        self.team = User.objects.create_user(username='team', phone='101', role='RESCUER')
        self.other = User.objects.create_user(username='other', phone='102', role='RESCUER')
        self.citizen = User.objects.create_user(username='citizen', phone='103', role='CITIZEN')
        self.zone = Zone.objects.create(name='Test zone', location_lat=16, location_lng=108,
            rescuers_needed=3, status='ACTIVE')
        self.payload = dict(location_lat='16.0000000', location_lng='108.0000000',
            people_count=2, emergency_type='RESCUE', phone='0912345678', note='Need help, water is rising')

    def submit(self):
        key = self.client.get('/rescue_operations/sos/draft/').data['tracking_key']
        with patch('ai.clustering.run_clustering'):
            result = self.client.post('/rescue_operations/sos/create/', self.payload, format='json', HTTP_X_SOS_KEY=key)
        self.assertEqual(result.status_code, 201, result.data)
        return result.data['id'], key

    def resources(self, team=None):
        self.client.force_authenticate(team or self.team)
        response = self.client.put('/reporting/resources/current/', {
            'vehicle_type': 'Thuyền', 'vehicle_count': 1, 'number_staff': 3,
            'specialties': ['RESCUE'], 'supplies': {'water': 5}, 'is_available': True}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def new_mission(self, actor=None):
        self.resources()
        self.sos = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)
        self.client.force_authenticate(actor or self.team)
        response = self.client.post('/reporting/missions/create/', {'rescuer': str(self.team.pk),
            'zone': str(self.zone.pk), 'sos_ids': [str(self.sos.pk)]}, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        return response.data['id']

    def action(self, mid, action, **kwargs):
        return self.client.post(f'/reporting/missions/{mid}/', {'action': action, **kwargs}, format='json')

    def test_team_position_is_shared_only_while_mission_is_running(self):
        from accounts.models import RescuerProfile
        RescuerProfile.objects.update_or_create(user=self.team, defaults={'current_lat': '16.05', 'current_lng': '108.02'})
        mission = Mission.objects.create(rescuer=self.team, zone=self.zone, status='ACCEPTED')
        sos = SOSSignal.objects.create(citizen=self.citizen, zone=self.zone, assigned_mission=mission,
            location_lat=16, location_lng=108)
        self.client.force_authenticate(self.citizen)
        url = f'/rescue_operations/sos/{sos.pk}/'
        for state, visible in [('ACCEPTED', False), ('ON_MY_WAY', True), ('ACTIVE', True),
                               ('NEEDS_HELP', True), ('COMPLETED', False)]:
            Mission.objects.filter(pk=mission.pk).update(status=state)
            team = self.client.get(url).data['assigned_rescuer']
            self.assertEqual(team['id'], self.team.pk)
            self.assertEqual('lat' in team, visible, state)
        Mission.objects.filter(pk=mission.pk).update(status='ACTIVE')
        self.assertAlmostEqual(self.client.get(url).data['assigned_rescuer']['lat'], 16.05)

    def test_guest_retry_and_private_tracking(self):
        sid, key = self.submit()
        retry = self.client.post('/rescue_operations/sos/create/', self.payload, format='json', HTTP_X_SOS_KEY=key)
        self.assertEqual(retry.data['id'], sid)
        self.assertEqual(SOSSignal.objects.count(), 1)
        self.assertEqual(self.client.get('/rescue_operations/sos/').status_code, 403)
        self.assertEqual(self.client.get(f'/rescue_operations/sos/{sid}/').status_code, 403)
        self.assertEqual(self.client.get(f'/rescue_operations/sos/{sid}/', HTTP_X_SOS_KEY=key).status_code, 200)
        self.assertNotIn('request_key', retry.data)
        restored = self.client.get('/rescue_operations/sos/draft/', HTTP_X_SOS_KEY=key)
        self.assertEqual(restored.data['sos']['id'], sid)

    def test_admin_marks_sos_seen_and_updates_unread_count(self):
        sos = SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108)
        count_url = '/rescue_operations/sos/unread-count/'
        seen_url = f'/rescue_operations/sos/{sos.pk}/seen/'

        for user in (None, self.citizen, self.team):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(count_url).status_code, 403)
            self.assertEqual(self.client.post(seen_url).status_code, 403)

        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get(count_url).data['count'], 1)
        first_page = self.client.get('/rescue_operations/sos/?include_images=0')
        self.assertIs(first_page.data['results'][0]['is_seen_by_admin'], False)

        for _ in range(2):
            response = self.client.post(seen_url)
            self.assertEqual(response.status_code, 200)
            self.assertIs(response.data['is_seen_by_admin'], True)

        sos.refresh_from_db()
        self.assertTrue(sos.is_seen_by_admin)
        self.assertEqual(self.client.get(count_url).data['count'], 0)
        updated_page = self.client.get('/rescue_operations/sos/?include_images=0')
        self.assertIs(updated_page.data['results'][0]['is_seen_by_admin'], True)

    def test_unread_count_ignores_closed_sos(self):
        for status in ('PENDING', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'):
            SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108, status=status)
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get('/rescue_operations/sos/unread-count/').data['count'], 2)

    def test_admin_assigns_a_team_to_one_sos_inside_a_zone(self):
        self.resources()
        target, other = (SOSSignal.objects.create(citizen=self.citizen, zone=self.zone, location_lat=16, location_lng=108)
                         for _ in range(2))
        self.client.force_authenticate(self.admin)
        response = self.client.post('/reporting/missions/create/', {
            'rescuer': str(self.team.pk), 'zone': str(self.zone.pk), 'sos_ids': [str(target.pk)],
        }, format='json')
        self.assertEqual(response.status_code, 201)
        target.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual(str(target.assigned_mission_id), str(response.data['id']))
        self.assertIsNone(other.assigned_mission_id)

    def test_citizen_sos_requires_previous_request_to_be_finished(self):
        self.client.force_authenticate(self.citizen)
        draft_path = '/rescue_operations/sos/draft/'
        create_path = '/rescue_operations/sos/create/'
        next_key = self.client.get(draft_path).data['tracking_key']
        SOSSignal.objects.create(
            citizen=self.citizen, signal_type='PING', location_lat=16, location_lng=108,
        )

        with patch('ai.sos_pipeline.schedule_new_sos'):
            first_id, first_key = self.submit()
            for active_status in ('PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'):
                with self.subTest(active_status=active_status):
                    SOSSignal.objects.filter(pk=first_id).update(status=active_status)
                    draft = self.client.get(draft_path)
                    self.assertEqual(draft.status_code, 409)
                    self.assertEqual(draft.data['code'], 'active_sos_exists')
                    self.assertEqual(draft.data['sos_id'], first_id)
                    blocked = self.client.post(
                        create_path, self.payload, format='json', HTTP_X_SOS_KEY=next_key,
                    )
                    self.assertEqual(blocked.status_code, 409)
                    self.assertEqual(blocked.data['sos_id'], first_id)

            retry = self.client.post(
                create_path, self.payload, format='json', HTTP_X_SOS_KEY=first_key,
            )
            self.assertEqual(retry.status_code, 200)
            self.assertEqual(retry.data['id'], first_id)
            self.assertEqual(SOSSignal.objects.filter(citizen=self.citizen, signal_type='SOS').count(), 1)

            SOSSignal.objects.filter(pk=first_id).update(status='RESOLVED')
            second = self.client.post(
                create_path, self.payload, format='json', HTTP_X_SOS_KEY=next_key,
            )
            self.assertEqual(second.status_code, 201, second.data)
            self.assertNotEqual(second.data['id'], first_id)
            cancelled = self.client.post(
                f"/rescue_operations/sos/{second.data['id']}/",
                {'action': 'cancel', 'message': 'No longer needed'},
            )
            self.assertEqual(cancelled.status_code, 200, cancelled.data)
            self.assertEqual(cancelled.data['status'], 'CANCELLED')
            third_id, _ = self.submit()
            self.assertNotEqual(third_id, second.data['id'])

    def test_guest_sos_checks_previous_signed_tickets_from_form(self):
        path = '/rescue_operations/sos/create/'
        with patch('ai.sos_pipeline.schedule_new_sos'):
            original_id, original_key = self.submit()
            next_key = self.client.get('/rescue_operations/sos/draft/').data['tracking_key']
            payload = {**self.payload, 'previous_sos_keys': ['invalid-key', original_key]}
            blocked = self.client.post(path, payload, format='multipart', HTTP_X_SOS_KEY=next_key)
            self.assertEqual(blocked.status_code, 409)
            self.assertEqual(blocked.data['sos_id'], original_id)
            self.assertEqual(SOSSignal.objects.count(), 1)

            self.client.post(
                f'/rescue_operations/sos/{original_id}/',
                {'action': 'cancel', 'message': 'No longer needed'},
                HTTP_X_SOS_KEY=original_key,
            )
            accepted = self.client.post(path, payload, format='multipart', HTTP_X_SOS_KEY=next_key)
            self.assertEqual(accepted.status_code, 201, accepted.data)
            self.assertNotEqual(accepted.data['id'], original_id)

    def test_wrong_guest_key_rejected(self):
        self.assertEqual(self.client.post('/rescue_operations/sos/create/', self.payload).status_code, 403)
        sid, key = self.submit()
        wrong = self.client.get('/rescue_operations/sos/draft/').data['tracking_key']
        self.assertEqual(self.client.get(f'/rescue_operations/sos/{sid}/', HTTP_X_SOS_KEY=wrong).status_code, 403)

    def test_cancel_keeps_history_and_requires_reason(self):
        sid, key = self.submit()
        path = f'/rescue_operations/sos/{sid}/'
        self.assertEqual(self.client.delete(path, HTTP_X_SOS_KEY=key).status_code, 400)
        self.assertEqual(self.client.post(path, {'action': 'cancel'}, HTTP_X_SOS_KEY=key).status_code, 400)
        result = self.client.post(path, {'action': 'cancel', 'message': 'No longer needed'}, HTTP_X_SOS_KEY=key)
        self.assertEqual(result.data['status'], 'CANCELLED')
        self.assertEqual(len(result.data['events']), 2)
        self.assertTrue(SOSSignal.objects.filter(pk=sid).exists())

    def test_verification_and_owner_response(self):
        sid, key = self.submit()
        path = f'/rescue_operations/sos/{sid}/'
        bad = self.client.post(path, {'action': 'verify', 'message': 'fake', 'verification_status': 'VERIFIED'}, HTTP_X_SOS_KEY=key)
        self.assertEqual(bad.status_code, 403)
        self.client.force_authenticate(self.admin)
        response = self.client.post(path, {'action': 'request_info', 'message': 'Please describe access'})
        self.assertEqual(response.status_code, 200)
        self.client.force_authenticate(None)
        response = self.client.post(path, {'action': 'update', 'message': 'Second floor'}, HTTP_X_SOS_KEY=key)
        self.assertEqual(len(response.data['events']), 3)

    def test_citizen_cannot_forge_owner_or_role(self):
        self.client.force_authenticate(self.citizen)
        self.payload['citizen'] = str(self.other.pk)
        sid, key = self.submit()
        self.assertEqual(SOSSignal.objects.get(pk=sid).citizen_id, self.citizen.pk)
        escalation = self.client.put(f'/accounts/profiles/{self.citizen.pk}/', {'role': 'ADMIN'})
        self.assertEqual(escalation.status_code, 403)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.post(f'/rescue_operations/sos/{sid}/', {'action':'cancel', 'message':'forged'}).status_code, 403)

    def test_resources_update_not_sum_and_persist_supplies(self):
        self.resources()
        self.resources()
        self.assertEqual(Resource.objects.filter(rescuer=self.team).count(), 1)
        response = self.client.get('/reporting/resources/current/')
        self.assertEqual(response.data['resource']['supplies'], {'water': 5})
        self.assertEqual(response.data['resource']['specialties'], ['RESCUE'])

    def test_mission_lifecycle_and_sos_events(self):
        mid = self.new_mission(self.admin)
        self.assertEqual(Mission.objects.get(pk=mid).status, 'PENDING_ACCEPTANCE')
        self.client.force_authenticate(self.team)
        self.assertEqual(self.action(mid, 'complete', message='too early').status_code, 400)
        for expected in ['ACCEPTED','ON_MY_WAY','ACTIVE']:
            response = self.action(mid, 'next')
            self.assertEqual(response.data['status'], expected, response.data)
        self.assertEqual(self.action(mid, 'complete', message='still open').status_code, 400)
        self.assertEqual(self.action(mid, 'resolve_sos', sos_id=str(self.sos.pk), message='Helped two people').status_code, 200)
        self.assertEqual(self.action(mid, 'complete', message='Completed rescue').data['status'], 'COMPLETED')
        self.sos.refresh_from_db()
        self.assertEqual(self.sos.status, 'RESOLVED')
        self.assertGreaterEqual(self.sos.events.count(), 4)

    def test_second_mission_and_resource_edits_blocked(self):
        mid = self.new_mission()
        result = self.client.post('/reporting/missions/create/', {'zone':str(self.zone.pk)}, format='json')
        self.assertEqual(result.status_code, 400)
        # Đang làm nhiệm vụ: số người/phương tiện bị khóa, chuyên môn chỉ được thêm, vật tư vẫn cập nhật được.
        current = '/reporting/resources/current/'
        response = self.client.put(current, {'number_staff': 10, 'vehicle_count': 9, 'supplies': {'water': 2}}, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.client.put(current, {'specialties': []}, format='json').status_code, 400)
        resource = Resource.objects.get(rescuer=self.team)
        self.assertEqual((resource.number_staff, resource.vehicle_count, resource.supplies, resource.specialties),
                         (3, 1, {'water': 2}, ['RESCUE']))
        self.assertEqual(self.client.put(f'/reporting/resources/{resource.pk}/', {'number_staff':10}).status_code, 400)

    def test_wrong_team_cannot_change_mission(self):
        mid = self.new_mission()
        self.client.force_authenticate(self.other)
        self.assertEqual(self.action(mid, 'next').status_code, 403)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.patch(f'/reporting/missions/{mid}/complete/').status_code, 401)

    def test_handover_returns_unresolved_sos_to_queue(self):
        mid = self.new_mission()
        self.assertEqual(self.action(mid, 'leave').status_code, 400)
        self.assertEqual(self.action(mid, 'leave', message='Vehicle unavailable').status_code, 200)
        self.sos.refresh_from_db()
        self.assertIsNone(self.sos.assigned_mission_id)
        self.assertEqual(self.sos.status, 'PENDING')
        self.assertFalse(self.client.get('/reporting/resources/current/').data['reserved'])

    def test_release_sos_returns_only_the_selected_point_to_the_zone_queue(self):
        mission = Mission.objects.create(rescuer=self.team, zone=self.zone, status='ACTIVE')
        other_mission = Mission.objects.create(rescuer=self.other, zone=self.zone, status='ACCEPTED')
        released = SOSSignal.objects.create(
            citizen=self.citizen, zone=self.zone, assigned_mission=mission, status='IN_PROGRESS',
            location_lat=16, location_lng=108, supplies_delivered={'water': 1},
        )
        kept = SOSSignal.objects.create(
            citizen=self.citizen, zone=self.zone, assigned_mission=mission, status='RESOLVED',
            location_lat=16, location_lng=108,
        )
        self.client.force_authenticate(self.other)
        forbidden = self.action(mission.pk, 'release_sos', sos_id=str(released.pk))
        self.assertEqual(forbidden.status_code, 403)
        wrong_mission = self.action(other_mission.pk, 'release_sos', sos_id=str(released.pk))
        self.assertEqual(wrong_mission.status_code, 404)

        self.client.force_authenticate(self.team)
        closed = self.action(mission.pk, 'release_sos', sos_id=str(kept.pk))
        self.assertEqual(closed.status_code, 400)
        response = self.action(mission.pk, 'release_sos', sos_id=str(released.pk))
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['status'], 'ACTIVE')
        self.assertEqual([row['id'] for row in response.data['sos']], [str(kept.pk)])
        released.refresh_from_db()
        self.assertEqual(released.status, 'PENDING')
        self.assertIsNone(released.assigned_mission_id)
        self.assertEqual(released.zone_id, self.zone.pk)
        self.assertEqual(released.supplies_delivered, {'water': 1})
        self.assertTrue(released.events.filter(kind='HANDOVER', actor=self.team).exists())

        self.client.force_authenticate(self.other)
        claimed = self.action(other_mission.pk, 'claim_sos', sos_id=str(released.pk))
        self.assertEqual(claimed.status_code, 200, claimed.data)
        released.refresh_from_db()
        self.assertEqual(released.assigned_mission_id, other_mission.pk)

    def test_release_last_standalone_sos_closes_empty_mission(self):
        mission = Mission.objects.create(rescuer=self.team, status='ACCEPTED')
        sos = SOSSignal.objects.create(
            citizen=self.citizen, assigned_mission=mission, status='ACKNOWLEDGED',
            location_lat=16, location_lng=108,
        )
        self.client.force_authenticate(self.team)
        response = self.action(mission.pk, 'release_sos', sos_id=str(sos.pk))
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['status'], 'CANCELLED')
        mission.refresh_from_db()
        self.assertIsNotNone(mission.completed_at)
        sos.refresh_from_db()
        self.assertIsNone(sos.assigned_mission_id)
        self.assertEqual(sos.status, 'PENDING')

    def test_support_does_not_change_main_status(self):
        mid = self.new_mission()
        self.action(mid, 'next')
        self.action(mid, 'next')
        response = self.action(mid, 'support', resource_type='Thuyền', quantity=1, message='Need another boat')
        self.assertEqual(response.data['status'], 'ACTIVE')
        self.assertEqual(SupportRequest.objects.count(), 1)
        self.resources(self.other)
        sid = SupportRequest.objects.get().pk
        response = self.client.post('/reporting/support/', {'id':sid})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['sos'], [])
        self.sos.refresh_from_db()
        self.assertEqual(str(self.sos.assigned_mission_id), str(mid))
        supporting_id = response.data['id']
        self.sos.supplies_needed = {'water': 1}
        self.sos.save(update_fields=['supplies_needed'])
        self.action(supporting_id, 'next')
        self.action(supporting_id, 'next')
        delivered = self.action(supporting_id, 'deliver_supplies', sos_id=str(self.sos.pk), supplies_delivered={'water': 1})
        self.assertEqual(delivered.status_code, 200, delivered.data)
        self.assertEqual(self.action(supporting_id, 'leave', message='Boat unavailable').status_code, 200)
        support = SupportRequest.objects.get(pk=sid)
        self.assertEqual(support.status, 'OPEN')
        self.assertIsNone(support.supporting_mission_id)
        self.client.force_authenticate(self.team)
        self.assertEqual(self.action(mid, 'leave', message='Hand over rescue').status_code, 200)
        support.refresh_from_db()
        self.assertEqual(support.status, 'CLOSED')

    def test_admin_can_dispatch_a_support_request_to_a_specific_team(self):
        mid = self.new_mission()
        self.action(mid, 'next')
        self.action(mid, 'next')
        self.action(mid, 'support', resource_type='Thuyền', quantity=1, message='Cần thêm một xuồng')
        support = SupportRequest.objects.get()
        self.resources(self.other)
        self.client.force_authenticate(self.admin)
        response = self.client.post('/reporting/support/', {
            'id': str(support.pk), 'rescuer': str(self.other.pk),
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['status'], 'PENDING_ACCEPTANCE')
        self.assertEqual(str(response.data['rescuer']), str(self.other.pk))
        support.refresh_from_db()
        self.assertEqual(support.status, 'ACCEPTED')

    def test_invalid_coordinates_and_counts(self):
        key = self.client.get('/rescue_operations/sos/draft/').data['tracking_key']
        for override in [{'location_lat':91}, {'people_count':0}]:
            response = self.client.post('/rescue_operations/sos/create/', {**self.payload, **override}, format='json', HTTP_X_SOS_KEY=key)
            self.assertEqual(response.status_code, 400)

    def test_note_is_required_but_name_and_address_are_optional(self):
        self.payload.update(phone='0912345678', contact_name='', address='', location_source='GPS')
        for note, expected in [('', 400), ('cứu', 400), ('Nước ngập 1m, có người già', 201)]:
            key = self.client.get('/rescue_operations/sos/draft/').data['tracking_key']
            with patch('ai.clustering.run_clustering'):
                response = self.client.post('/rescue_operations/sos/create/', {**self.payload, 'note': note},
                    format='json', HTTP_X_SOS_KEY=key)
            self.assertEqual(response.status_code, expected, response.data)

    def test_still_need_help_reopens_and_preserves_history(self):
        mid = self.new_mission()
        self.action(mid, 'next'); self.action(mid, 'next')
        self.action(mid, 'resolve_sos', sos_id=str(self.sos.pk), message='Helped')
        self.client.force_authenticate(self.citizen)
        response = self.client.post(f'/rescue_operations/sos/{self.sos.pk}/', {'action':'still_need_help','message':'Need more assistance'})
        self.assertEqual(response.data['status'], 'PENDING')
        self.assertIsNone(response.data['assigned_rescuer'])

    def test_multiple_teams_can_join_same_zone(self):
        # Đội 1 tham gia zone
        self.resources(self.team)
        self.client.force_authenticate(self.team)
        res1 = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk)}, format='json')
        self.assertEqual(res1.status_code, 201)

        # Đội 2 cũng tham gia cùng zone thành công
        self.resources(self.other)
        self.client.force_authenticate(self.other)
        res2 = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk)}, format='json')
        self.assertEqual(res2.status_code, 201)

        # Cả 2 đội đều có mission ACTIVE/ACCEPTED tại zone
        self.assertEqual(Mission.objects.filter(zone=self.zone, status__in=['ACCEPTED', 'ACTIVE']).count(), 2)

    def test_claim_specific_sos_and_locking(self):
        sos1 = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)
        sos2 = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)

        # Đội 1 vào zone và nhận sos1
        self.resources(self.team)
        self.client.force_authenticate(self.team)
        m1_id = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk)}, format='json').data['id']
        claim1 = self.action(m1_id, 'claim_sos', sos_id=str(sos1.pk))
        self.assertEqual(claim1.status_code, 200)
        sos1.refresh_from_db()
        self.assertEqual(str(sos1.assigned_mission_id), str(m1_id))

        # Đội 2 vào zone và thử nhận sos1 (đã có đội 1 nhận) -> Phải bị từ chối
        self.resources(self.other)
        self.client.force_authenticate(self.other)
        m2_id = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk)}, format='json').data['id']
        claim_blocked = self.action(m2_id, 'claim_sos', sos_id=str(sos1.pk))
        self.assertEqual(claim_blocked.status_code, 400)

        # Nhưng Đội 2 nhận sos2 thì thành công
        claim2 = self.action(m2_id, 'claim_sos', sos_id=str(sos2.pk))
        self.assertEqual(claim2.status_code, 200)
        sos2.refresh_from_db()
        self.assertEqual(str(sos2.assigned_mission_id), str(m2_id))

    def test_claim_requires_explicit_sos(self):
        sos = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)
        self.resources(self.team)
        self.client.force_authenticate(self.team)
        mission_id = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk)}, format='json').data['id']
        response = self.action(mission_id, 'claim_sos')
        self.assertEqual(response.status_code, 400)
        sos.refresh_from_db()
        self.assertIsNone(sos.assigned_mission_id)

    def test_only_admin_can_mark_zone_seen(self):
        zone_url = f'/rescue_operations/zones/{self.zone.pk}/'
        count_url = '/rescue_operations/zones/unread-count/'
        for user in (None, self.citizen, self.team):
            self.client.force_authenticate(user)
            self.assertIs(self.client.get(zone_url).data['is_seen_by_admin'], False)
            self.assertEqual(self.client.post(zone_url + 'seen/').status_code, 403)
            self.assertEqual(self.client.get(count_url).status_code, 403)

        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get(count_url).data['count'], 1)
        for _ in range(2):
            response = self.client.post(zone_url + 'seen/')
            self.assertEqual(response.status_code, 200)
            self.assertIs(response.data['is_seen_by_admin'], True)

        self.zone.refresh_from_db()
        self.assertTrue(self.zone.is_seen_by_admin)
        self.assertEqual(self.client.get(count_url).data['count'], 0)
        self.assertIs(self.client.get('/rescue_operations/zones/').data['results'][0]['is_seen_by_admin'], True)
        edited = self.client.put(zone_url, {'name': 'Updated zone', 'is_seen_by_admin': False})
        self.assertEqual(edited.status_code, 200)
        self.assertIs(edited.data['is_seen_by_admin'], True)

    def test_zone_cannot_close_while_work_is_open(self):
        self.sos = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)
        self.client.force_authenticate(self.admin)
        response = self.client.put(f'/rescue_operations/zones/{self.zone.pk}/', {'status': 'RESOLVED'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.sos.status = 'RESOLVED'
        self.sos.save(update_fields=['status'])
        response = self.client.put(f'/rescue_operations/zones/{self.zone.pk}/', {'status': 'RESOLVED'}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def test_incorrect_sos_is_removed_from_zone_and_assignment(self):
        mission_id = self.new_mission(self.admin)
        self.client.force_authenticate(self.admin)
        response = self.client.post(f'/rescue_operations/sos/{self.sos.pk}/', {
            'action': 'verify', 'verification_status': 'INCORRECT', 'message': 'Thông tin không chính xác',
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.sos.refresh_from_db()
        self.zone.refresh_from_db()
        self.assertEqual(self.sos.status, 'CANCELLED')
        self.assertIsNone(self.sos.zone_id)
        self.assertIsNone(self.sos.assigned_mission_id)
        self.assertEqual(self.zone.people_affected, 0)
        self.assertTrue(Mission.objects.get(pk=mission_id).events.filter(message__icontains='không chính xác').exists())

    def test_deliver_supplies_recording(self):
        self.resources(self.team)
        resource = Resource.objects.get(rescuer=self.team)
        resource.supplies = {'food': 3, 'water': 5}
        resource.save(update_fields=['supplies'])
        self.sos = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108,
                                            supplies_needed={'food': 5, 'water': 10})
        self.client.force_authenticate(self.team)
        mid = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk), 'sos_ids': [str(self.sos.pk)]}, format='json').data['id']
        self.action(mid, 'next') # ON_MY_WAY
        self.action(mid, 'next') # ACTIVE

        deliver_res = self.action(mid, 'deliver_supplies', sos_id=str(self.sos.pk), supplies_delivered={'food': 2, 'water': 4}, message='Giao lương thực đợt 1')
        self.assertEqual(deliver_res.status_code, 200)
        self.sos.refresh_from_db()
        self.assertEqual(self.sos.supplies_delivered, {'food': 2, 'water': 4})
        resource.refresh_from_db()
        self.assertEqual(resource.supplies, {'food': 1, 'water': 1})

    def test_admin_dispatches_single_sos_without_creating_zone(self):
        self.resources(self.team)
        single = SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108)
        self.client.force_authenticate(self.admin)
        response = self.client.post('/reporting/missions/create/', {
            'rescuer': str(self.team.pk), 'sos_ids': [str(single.pk)], 'role': 'Cứu hộ ca đơn lẻ'
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertIsNone(response.data['zone'])
        single.refresh_from_db()
        self.assertEqual(str(single.assigned_mission_id), str(response.data['id']))

    def test_team_accepts_single_sos_only_once(self):
        single = SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108)
        payload = {'sos_ids': [str(single.pk)], 'role': 'Đội Cứu hộ'}
        self.client.force_authenticate(self.team)
        blocked = self.client.post('/reporting/missions/create/', payload, format='json')
        self.assertEqual(blocked.status_code, 400)
        self.assertIn('nguồn lực', str(blocked.data))
        self.resources(self.team)
        response = self.client.post('/reporting/missions/create/', payload, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['status'], 'ACCEPTED')
        self.resources(self.other)
        late = self.client.post('/reporting/missions/create/', payload, format='json')
        self.assertEqual(late.status_code, 400)
        self.assertIn('đã có đội nhận', str(late.data))

    def test_admin_can_move_and_detach_unassigned_sos(self):
        single = SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108)
        self.client.force_authenticate(self.admin)
        moved = self.client.post('/rescue_operations/zones/manage/', {
            'action': 'move_sos', 'target_zone': str(self.zone.pk), 'sos_ids': [str(single.pk)]
        }, format='json')
        self.assertEqual(moved.status_code, 200, moved.data)
        single.refresh_from_db()
        self.assertEqual(single.zone_id, self.zone.pk)
        detached = self.client.post('/rescue_operations/zones/manage/', {
            'action': 'detach_sos', 'sos_ids': [str(single.pk)]
        }, format='json')
        self.assertEqual(detached.status_code, 200, detached.data)
        single.refresh_from_db()
        self.assertIsNone(single.zone_id)

    def test_admin_can_merge_an_idle_zone(self):
        source = Zone.objects.create(name='Source', location_lat=16.004, location_lng=108.004)
        signal = SOSSignal.objects.create(zone=source, citizen=self.citizen, location_lat=16.004, location_lng=108.004)
        self.client.force_authenticate(self.admin)
        response = self.client.post('/rescue_operations/zones/manage/', {
            'action': 'merge_zones', 'source_zone_ids': [str(source.pk)], 'target_zone': str(self.zone.pk)
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        signal.refresh_from_db()
        self.zone.refresh_from_db()
        self.assertEqual(signal.zone_id, self.zone.pk)
        self.assertFalse(Zone.objects.filter(pk=source.pk).exists())
        self.assertGreater(self.zone.radius_meters, 300)
        self.assertAlmostEqual(float(self.zone.location_lat), 16.002, places=3)
        self.assertAlmostEqual(float(self.zone.location_lng), 108.002, places=3)

    def test_admin_cannot_merge_distant_zone(self):
        far_source = Zone.objects.create(name='FarSource', location_lat=16.02, location_lng=108.02)
        self.client.force_authenticate(self.admin)
        response = self.client.post('/rescue_operations/zones/manage/', {
            'action': 'merge_zones', 'source_zone_ids': [str(far_source.pk)], 'target_zone': str(self.zone.pk)
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertTrue(Zone.objects.filter(pk=far_source.pk).exists())

    def test_admin_updates_supply_need_and_overdelivery_is_blocked(self):
        self.sos = SOSSignal.objects.create(zone=self.zone, citizen=self.citizen, location_lat=16, location_lng=108)
        self.client.force_authenticate(self.admin)
        response = self.client.post(f'/rescue_operations/sos/{self.sos.pk}/', {
            'action': 'update_supplies_needed', 'supplies_needed': {'water': 2}, 'message': 'Cần nước'
        }, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        self.resources(self.team)
        self.client.force_authenticate(self.team)
        mid = self.client.post('/reporting/missions/create/', {'zone': str(self.zone.pk), 'sos_ids': [str(self.sos.pk)]}, format='json').data['id']
        self.action(mid, 'next'); self.action(mid, 'next')
        blocked = self.action(mid, 'deliver_supplies', sos_id=str(self.sos.pk), supplies_delivered={'water': 3})
        self.assertEqual(blocked.status_code, 400)

    def test_zone_and_compact_sos_lists_do_not_add_queries_per_row(self):
        for index in range(12):
            SOSSignal.objects.create(zone=self.zone, citizen=self.citizen,
                location_lat=16, location_lng=108, note=f'SOS {index}')
        self.client.force_authenticate(self.admin)
        with CaptureQueriesContext(connection) as zone_queries:
            zone_response = self.client.get('/rescue_operations/zones/?limit=100')
        with CaptureQueriesContext(connection) as sos_queries:
            sos_response = self.client.get('/rescue_operations/sos/?include_images=0&limit=100')
        self.assertEqual(zone_response.status_code, 200)
        self.assertEqual(sos_response.status_code, 200)
        self.assertLessEqual(len(zone_queries), 3)
        self.assertLessEqual(len(sos_queries), 3)

    def test_fake_sos_4_strike_escalation_and_visibility(self):
        from django.core import mail
        from communications.models import Alert
        from accounts.models import AccountEvent

        self.citizen.email = 'citizen@example.com'
        self.citizen.save(update_fields=['email'])
        other_citizen = User.objects.create_user(username='other_c', phone='199', role='CITIZEN')

        signals = [
            SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108, note=f'Tin giả {i}')
            for i in range(1, 5)
        ]

        # Lần 1: Nhắc nhở Citizen (chỉ citizen này thấy, other_citizen không thấy)
        self.client.force_authenticate(self.admin)
        r1 = self.client.post(f'/rescue_operations/sos/{signals[0].pk}/', {
            'action': 'verify', 'verification_status': 'INCORRECT', 'message': 'Không có mặt tại vị trí'
        }, format='json')
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.data['fake_sos_enforcement']['level'], 1)
        self.assertEqual(Alert.objects.filter(recipient_user=self.citizen).count(), 1)
        self.client.force_authenticate(other_citizen)
        self.assertEqual(self.client.get('/communications/alerts/').data['count'], 0)

        # Lần 2: Cảnh báo nghiêm trọng
        self.client.force_authenticate(self.admin)
        r2 = self.client.post(f'/rescue_operations/sos/{signals[1].pk}/', {
            'action': 'verify', 'verification_status': 'INCORRECT', 'message': 'Thuê bao'
        }, format='json')
        self.assertEqual(r2.data['fake_sos_enforcement']['level'], 2)
        self.assertEqual(Alert.objects.filter(recipient_user=self.citizen).count(), 2)

        # Lần 3: Đánh dấu lịch sử SOS giả -> SOS tiếp theo hiện cảnh báo cho Admin & Rescuer, KHÔNG hiện cho Citizen
        r3 = self.client.post(f'/rescue_operations/sos/{signals[2].pk}/', {
            'action': 'verify', 'verification_status': 'INCORRECT', 'message': 'Báo đùa lần 3'
        }, format='json')
        self.assertEqual(r3.data['fake_sos_enforcement']['level'], 3)
        self.citizen.refresh_from_db()
        self.assertTrue(self.citizen.is_active)

        next_sos = SOSSignal.objects.create(citizen=self.citizen, location_lat=16, location_lng=108, note='SOS thứ 4')
        self.client.force_authenticate(self.admin)
        admin_view = self.client.get(f'/rescue_operations/sos/{next_sos.pk}/')
        self.assertIsNotNone(admin_view.data['fake_sos_warning'])
        self.client.force_authenticate(self.team)
        rescuer_view = self.client.get(f'/rescue_operations/sos/{next_sos.pk}/')
        self.assertIsNotNone(rescuer_view.data['fake_sos_warning'])
        self.client.force_authenticate(self.citizen)
        citizen_view = self.client.get(f'/rescue_operations/sos/{next_sos.pk}/')
        self.assertIsNone(citizen_view.data['fake_sos_warning'])

        # Admin xem chi tiết Account thấy đủ danh sách SOS bị đánh dấu giả
        self.client.force_authenticate(self.admin)
        acc_detail = self.client.get(f'/accounts/profiles/{self.citizen.pk}/')
        self.assertEqual(acc_detail.data['fake_sos_count'], 3)
        self.assertEqual(len(acc_detail.data['fake_sos_list']), 3)

        # Lần 4: Khóa tài khoản & gửi email hướng dẫn khiếu nại
        r4 = self.client.post(f'/rescue_operations/sos/{signals[3].pk}/', {
            'action': 'verify', 'verification_status': 'INCORRECT', 'message': 'Báo giả lần 4'
        }, format='json')
        self.assertEqual(r4.data['fake_sos_enforcement']['level'], 4)
        self.assertTrue(r4.data['fake_sos_enforcement']['account_banned'])
        self.assertTrue(r4.data['fake_sos_enforcement']['email_sent'])
        self.citizen.refresh_from_db()
        self.assertFalse(self.citizen.is_active)
        self.assertTrue(AccountEvent.objects.filter(user=self.citizen, action='ban').exists())
        self.assertTrue(any('khiếu nại' in m.body.lower() for m in mail.outbox))
