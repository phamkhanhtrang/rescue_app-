import logging

from .models import Alert

logger = logging.getLogger(__name__)


def notify_user(
    user,
    title: str,
    description: str,
    *,
    category: str = 'system',
    severity: str = 'LOW',
    message_type: str = 'BROADCAST',
    audience: str | None = None,
    zone=None,
):
    """Create a personal system Alert for a single user without raising on failure."""
    if not user or not getattr(user, 'pk', None):
        return None
    resolved_audience = audience or ('RESCUER' if getattr(user, 'role', '') == 'RESCUER' else 'CITIZEN')
    try:
        return Alert.objects.create(
            recipient_user=user,
            zone=zone,
            audience=resolved_audience,
            source='SYSTEM',
            category=category,
            severity=severity,
            message_type=message_type,
            title=str(title)[:255],
            description=str(description),
        )
    except Exception:
        logger.exception('Failed to create system notification for user %s', getattr(user, 'pk', None))
        return None


def notify_users(users, title: str, description: str, **kwargs):
    """Create personal system Alerts for a deduplicated iterable of users."""
    seen = set()
    created = []
    for user in users:
        uid = getattr(user, 'pk', None)
        if not uid or uid in seen:
            continue
        seen.add(uid)
        alert = notify_user(user, title, description, **kwargs)
        if alert is not None:
            created.append(alert)
    return created
