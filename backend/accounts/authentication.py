from django.db.models import Exists
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken
from .models import RevokedSession, User


def issue_session(user):
    refresh = RefreshToken.for_user(user)
    refresh['role'] = user.role
    refresh['session_version'] = user.session_version
    refresh['sid'] = refresh['jti']
    access = refresh.access_token
    access['role'] = user.role
    access['session_version'] = user.session_version
    access['sid'] = refresh['jti']
    return {'access': str(access), 'refresh': str(refresh)}


class AccountJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        # Gộp tài khoản và trạng thái thu hồi phiên vào một truy vấn (DB ở xa, ~100ms/truy vấn).
        try:
            user_id = validated_token[api_settings.USER_ID_CLAIM]
        except KeyError as exc:
            raise InvalidToken('Token không có thông tin tài khoản.') from exc
        user = User.objects.annotate(
            _session_revoked=Exists(RevokedSession.objects.filter(sid=validated_token.get('sid', '')))
        ).filter(**{api_settings.USER_ID_FIELD: user_id}).first()
        if user is None:
            raise AuthenticationFailed('Không tìm thấy tài khoản.', code='user_not_found')
        if not user.is_active:
            raise AuthenticationFailed('Tài khoản đã bị khóa.', code='user_inactive')
        if validated_token.get('session_version', 0) != user.session_version:
            raise AuthenticationFailed('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.')
        if user._session_revoked:
            raise AuthenticationFailed('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.')
        return user
