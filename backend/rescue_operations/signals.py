from django.db.models.signals import post_save
from django.dispatch import receiver
from .models import SOSSignal, Zone


@receiver(post_save, sender=Zone)
def notify_zone_created(sender, instance, created, raw, using, **kwargs):
    if not created or raw:
        return

    from communications.models import Notification

    Notification.objects.using(using).create(
        zone=instance,
        title=f'Khu vực mới: {instance.name}',
        message=f'Mức độ: {instance.get_severity_display()}.',
    )


@receiver(post_save, sender=SOSSignal)
def sos_post_save(sender, instance, **kwargs):
    if instance.zone_id:
        from .flow import recount
        recount(instance.zone_id)
