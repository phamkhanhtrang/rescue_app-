# Generated manually to match Notification.mission addition

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("communications", "0008_remove_notification_notif_has_target_and_more"),
        ("reporting", "0007_alter_resource_supplies"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="notification",
            name="notif_has_target",
        ),
        migrations.AddField(
            model_name="notification",
            name="mission",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="notifications",
                to="reporting.mission",
            ),
        ),
        migrations.AddConstraint(
            model_name="notification",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    ("crowd_report__isnull", False),
                    ("crowd_report_vote__isnull", False),
                    ("zone__isnull", False),
                    ("mission__isnull", False),
                    _connector="OR",
                ),
                name="notif_has_target",
            ),
        ),
    ]

