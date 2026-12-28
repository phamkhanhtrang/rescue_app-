from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken
from .authentication import AccountJWTAuthentication, issue_session
from .models import RevokedSession, User


class TokenRefreshTests(TestCase):
    def test_refresh_then_access_protected_endpoint(self):
        user = User.objects.create_user(username='refresh-admin', phone='refresh-test', role='ADMIN')
        client = APIClient()
        response = client.post('/accounts/token/refresh/', {'refresh': str(RefreshToken.for_user(user))})
        self.assertEqual(response.status_code, 200)
        client.credentials(HTTP_AUTHORIZATION='Bearer ' + response.data['access'])
        self.assertEqual(client.get('/accounts/profiles/').status_code, 200)

    def _get_me(self, token):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION='Bearer ' + token)
        return client.get('/accounts/me/').status_code

    def test_access_token_rejected_when_session_is_no_longer_valid(self):
        user = User.objects.create_user(username='session-user', phone='session-test', role='ADMIN')
        token = issue_session(user)['access']
        self.assertEqual(self._get_me(token), 200)

        revoked = RevokedSession.objects.create(sid=AccessToken(token)['sid'], expires_at=timezone.now())
        self.assertEqual(self._get_me(token), 401)
        revoked.delete()

        for change in ({'is_active': False}, {'session_version': 1}):
            User.objects.filter(pk=user.pk).update(**change)
            self.assertEqual(self._get_me(token), 401, change)
            User.objects.filter(pk=user.pk).update(is_active=True, session_version=0)
        self.assertEqual(self._get_me(token), 200)

        user.delete()
        self.assertEqual(self._get_me(token), 401)

    def test_authentication_uses_one_query(self):
        user = User.objects.create_user(username='query-user', phone='query-test', role='ADMIN')
        token = AccessToken(issue_session(user)['access'])
        with self.assertNumQueries(1):
            AccountJWTAuthentication().get_user(token)

    def test_invalid_refresh_rejected(self):
        self.assertEqual(APIClient().post('/accounts/token/refresh/', {'refresh': 'invalid'}).status_code, 401)
