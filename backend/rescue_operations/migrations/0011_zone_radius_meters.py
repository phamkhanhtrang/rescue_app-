# Generated manually to add Zone.radius_meters

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('rescue_operations', '0010_sossignal_ai_analysis'),
    ]

    operations = [
        migrations.AddField(
            model_name='zone',
            name='radius_meters',
            field=models.IntegerField(default=300, verbose_name='Bán kính vùng (mét)'),
        ),
    ]

