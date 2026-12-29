from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('rescue_operations', '0016_crowdreport_passability_crowdreport_report_scope_and_more'),
    ]

    operations = [
        migrations.AlterField(
            model_name='sossignal',
            name='location_lat',
            field=models.DecimalField(blank=True, decimal_places=7, max_digits=10, null=True, verbose_name='Vĩ độ'),
        ),
        migrations.AlterField(
            model_name='sossignal',
            name='location_lng',
            field=models.DecimalField(blank=True, decimal_places=7, max_digits=10, null=True, verbose_name='Kinh độ'),
        ),
    ]
