import uuid
from django.db import models


# ============================================================
# NHÓM 4: NHIỆM VỤ & ĐIỀU PHỐI
# ============================================================

class Mission(models.Model):
    """
    Nhiệm vụ Cứu hộ: gán cứu hộ viên vào một vùng sự cố.
    """
    STATUS_CHOICES = (
        ('PENDING_ACCEPTANCE', 'Chờ đội nhận'),
        ('ACCEPTED', 'Đã nhận'),
        ('ACTIVE', 'Đang thực hiện'),
        ('COMPLETED', 'Hoàn thành'),
        ('CANCELLED', 'Đã hủy'),
        ('ON_MY_WAY', 'Đang di chuyển'),
        ('NEEDS_HELP', 'Cần chi viện khẩn cấp'),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    zone = models.ForeignKey(
        'rescue_operations.Zone',
        on_delete=models.SET_NULL,
        null=True,
        related_name='missions',
        verbose_name='Vùng nhiệm vụ'
    )
    rescuer = models.ForeignKey(
        'accounts.User',
        on_delete=models.SET_NULL,
        null=True,
        related_name='missions',
        verbose_name='Cứu hộ viên'
    )
    role = models.CharField(max_length=100, blank=True, null=True, verbose_name='Vai trò trong nhiệm vụ')
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default='PENDING_ACCEPTANCE', verbose_name='Trạng thái')
    allocated_staff = models.PositiveIntegerField(default=0)
    allocated_vehicles = models.PositiveIntegerField(default=0)
    outcome_note = models.TextField(blank=True)
    joined_at = models.DateTimeField(auto_now_add=True, verbose_name='Thời điểm tham gia')
    completed_at = models.DateTimeField(null=True, blank=True, verbose_name='Thời điểm hoàn thành')

    class Meta:
        verbose_name = 'Nhiệm vụ'
        verbose_name_plural = 'Nhiệm vụ'
        db_table = 'missions'
        ordering = ['-joined_at']
        indexes = [
            models.Index(fields=['rescuer', 'status'], name='idx_mission_resc_status'),
            models.Index(fields=['zone', 'status'], name='idx_mission_zone_status'),
        ]

    def __str__(self):
        rescuer_name = self.rescuer.full_name if self.rescuer else 'N/A'
        zone_name = self.zone.name if self.zone else 'N/A'
        return f"Nhiệm vụ: {rescuer_name} → {zone_name} [{self.status}]"


SUPPLIES_META = {
    'water': {'label': 'Nước uống', 'unit': 'thùng'},
    'medicine': {'label': 'Thuốc men cơ bản', 'unit': 'hộp'},
    'first_aid': {'label': 'Bộ sơ cứu / Băng gạc', 'unit': 'bộ'},
    'oxygen': {'label': 'Bình oxy / Thiết bị cấp cứu', 'unit': 'bình'},
    'rice': {'label': 'Lương khô / Gạo', 'unit': 'bao'},
    'food': {'label': 'Thực phẩm / Mì gói', 'unit': 'thùng'},
    'life_jacket': {'label': 'Áo phao', 'unit': 'cái'},
    'rescue_rope': {'label': 'Phao / Dây cứu sinh', 'unit': 'bộ'},
    'flashlight': {'label': 'Đèn pin / Bộ đàm', 'unit': 'cái'},
}


class Resource(models.Model):
    """
    Nguồn lực khai báo bởi cứu hộ viên.
    supplies lưu dưới dạng JSON danh sách mã vật tư đã chọn:
    ["food", "rice"]
    (vẫn tương thích dữ liệu cũ dạng dict {"food": 100, "water": 50}).
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    rescuer = models.ForeignKey(
        'accounts.User',
        on_delete=models.CASCADE,
        related_name='resources',
        verbose_name='Chủ sở hữu nguồn lực'
    )
    vehicle_type = models.CharField(
        max_length=100, blank=True, null=True, verbose_name='Loại phương tiện'
    )
    is_available = models.BooleanField(default=True, verbose_name='Sẵn sàng điều phối')
    number_staff = models.IntegerField(default=1, verbose_name='Số lượng thành viên trong nhóm')
    vehicle_count = models.PositiveIntegerField(default=1)
    specialties = models.JSONField(default=list, blank=True)
    supplies = models.JSONField(default=list, blank=True, verbose_name='Chi tiết vật tư (JSON)')
    verification_status = models.CharField(max_length=20, default='SELF_DECLARED')
    confirmed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'Nguồn lực'
        verbose_name_plural = 'Nguồn lực'
        db_table = 'resources'

    def save(self, *args, **kwargs):
        if isinstance(self.supplies, list):
            self.supplies = list(
                dict.fromkeys(
                    k.strip()[:80] for k in self.supplies
                    if isinstance(k, str) and k.strip()
                )
            )
        elif isinstance(self.supplies, dict):
            self.supplies = {
                k: int(v)
                for k, v in self.supplies.items()
                if k in SUPPLIES_META
                and not isinstance(v, bool)
                and isinstance(v, (int, float))
                and int(v) > 0
            }
        else:
            self.supplies = []
        super().save(*args, **kwargs)

    def __str__(self):
        rescuer_name = self.rescuer.full_name if self.rescuer else 'N/A'
        return f"Nguồn lực của {rescuer_name} - {self.vehicle_type or 'Chưa khai báo'}"

class SupportRequest(models.Model):
    mission = models.ForeignKey(Mission, on_delete=models.CASCADE, related_name='support_requests')
    resource_type = models.CharField(max_length=100)
    quantity = models.PositiveIntegerField(default=1)
    note = models.TextField()
    status = models.CharField(max_length=15, default='OPEN')
    supporting_mission = models.ForeignKey(Mission, null=True, blank=True,
        on_delete=models.SET_NULL, related_name='supporting_requests')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=['status', 'mission'], name='idx_support_status')]


class MissionEvent(models.Model):
    mission = models.ForeignKey(Mission, on_delete=models.CASCADE, related_name='events')
    actor = models.ForeignKey('accounts.User', null=True, on_delete=models.SET_NULL)
    message = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']


class RescuerAnomalyLog(models.Model):
    """Lưu trữ lịch sử và bằng chứng các dấu hiệu cảnh báo cần xác minh cứu hộ."""
    ANOMALY_TYPE_CHOICES = (
        ('GPS_SPOOF', 'Nghi vấn nhảy tọa độ / Fake GPS'),
        ('WRONG_ZONE', 'Sai vùng phân công khi hoạt động cứu hộ'),
        ('ABANDONED_MISSION', 'Ngừng tham gia sau khi đã chấp nhận'),
        ('ACCEPTANCE_TIMEOUT', 'Quá hạn xác nhận nhiệm vụ được giao'),
        ('LOW_ACCEPTANCE', 'Ít xác nhận nhiệm vụ được giao'),
    )
    SEVERITY_CHOICES = (
        ('LOW', 'Nhẹ'),
        ('MEDIUM', 'Trung bình'),
        ('HIGH', 'Nghiêm trọng'),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    rescuer = models.ForeignKey(
        'accounts.User',
        on_delete=models.CASCADE,
        related_name='anomaly_logs',
        verbose_name='Đội cứu hộ',
    )
    mission = models.ForeignKey(
        Mission,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='anomaly_logs',
        verbose_name='Nhiệm vụ liên quan',
    )
    anomaly_type = models.CharField(max_length=32, choices=ANOMALY_TYPE_CHOICES, verbose_name='Loại bất thường')
    severity = models.CharField(max_length=10, choices=SEVERITY_CHOICES, default='MEDIUM', verbose_name='Mức độ')
    description = models.TextField(verbose_name='Mô tả chi tiết')
    evidence = models.JSONField(default=dict, blank=True, verbose_name='Bằng chứng (JSON)')
    is_resolved = models.BooleanField(default=False, verbose_name='Admin đã xác minh/xử lý')
    resolved_by = models.ForeignKey(
        'accounts.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='resolved_anomalies',
        verbose_name='Người xác minh',
    )
    resolved_note = models.TextField(blank=True, default='', verbose_name='Ghi chú xử lý')
    resolved_at = models.DateTimeField(null=True, blank=True, verbose_name='Thời điểm xác minh')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'rescuer_anomaly_logs'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['rescuer', 'is_resolved', '-created_at'], name='idx_anom_resc_res'),
            models.Index(fields=['anomaly_type', '-created_at'], name='idx_anom_type'),
        ]

    def __str__(self):
        return f"{self.rescuer_id} - {self.anomaly_type} ({self.severity})"
