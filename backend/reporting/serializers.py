from rest_framework import serializers
from .models import Mission, Resource
from .models import SUPPLIES_META



class MissionSerializer(serializers.ModelSerializer):
    rescuer_name  = serializers.ReadOnlyField(source='rescuer.full_name')
    rescuer_phone = serializers.ReadOnlyField(source='rescuer.phone')
    zone_name     = serializers.ReadOnlyField(source='zone.name')

    # ── Trường từ RescuerProfile (truy cập an toàn) ─────────────────────────
    rescuer_unit      = serializers.SerializerMethodField()
    rescuer_rank      = serializers.SerializerMethodField()
    rescuer_specialty = serializers.SerializerMethodField()
    rescuer_on_duty   = serializers.SerializerMethodField()
    rescuer_lat       = serializers.SerializerMethodField()
    rescuer_lng       = serializers.SerializerMethodField()

    class Meta:
        model = Mission
        fields = [
            'id', 'zone', 'zone_name',
            'rescuer', 'rescuer_name', 'rescuer_phone',
            'rescuer_unit', 'rescuer_rank', 'rescuer_specialty',
            'rescuer_on_duty', 'rescuer_lat', 'rescuer_lng',
            'role', 'status',
            'joined_at', 'completed_at',
        ]
        read_only_fields = ['id', 'joined_at']

    def _get_profile(self, obj):
        """Lấy RescuerProfile an toàn — không raise exception nếu chưa tồn tại."""
        try:
            return obj.rescuer.rescuer_profile if obj.rescuer else None
        except Exception:
            return None

    def get_rescuer_unit(self, obj):
        rp = self._get_profile(obj)
        return rp.unit_name if rp else None

    def get_rescuer_rank(self, obj):
        rp = self._get_profile(obj)
        return rp.rank if rp else None

    def get_rescuer_specialty(self, obj):
        rp = self._get_profile(obj)
        if not rp:
            return None
        try:
            return rp.get_specialty_display()
        except Exception:
            return rp.specialty

    def get_rescuer_on_duty(self, obj):
        rp = self._get_profile(obj)
        return bool(rp.is_on_duty) if rp else False

    def get_rescuer_lat(self, obj):
        rp = self._get_profile(obj)
        return float(rp.current_lat) if rp and rp.current_lat is not None else None

    def get_rescuer_lng(self, obj):
        rp = self._get_profile(obj)
        return float(rp.current_lng) if rp and rp.current_lng is not None else None

ALLOWED_SPECIALTIES = ['RESCUE', 'MEDICAL', 'FOOD', 'LOGISTICS', 'COMMAND']
MAX_SUPPLY_QUANTITY = 100000
class ResourceSerializer(serializers.ModelSerializer):
    rescuer_name = serializers.ReadOnlyField(source='rescuer.full_name')
    supplies_detail = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = Resource
        fields = [
        'id', 'rescuer', 'rescuer_name',
        'vehicle_type', 'vehicle_count', 'number_staff',
        'specialties', 'supplies', 'supplies_detail',
        'is_available', 'created_at', 'updated_at', 'confirmed_at', 'verification_status',
    ]
        read_only_fields = [
            'id', 'rescuer', 'created_at', 'updated_at', 'confirmed_at', 'verification_status',
        ]

    def get_supplies_detail(self, obj):
        if isinstance(obj.supplies, list):
            details = []
            for key in obj.supplies:
                meta = SUPPLIES_META.get(key)
                if meta:
                    details.append({
                        'id': key,
                        'label': meta['label'],
                        'unit': meta['unit'],
                    })
                elif isinstance(key, str) and key.strip():
                    details.append({
                        'id': key,
                        'label': key.strip(),
                        'unit': 'mục',
                        'custom': True,
                    })
            return details
        if not isinstance(obj.supplies, dict):
            return []
        details = []
        for key, qty in obj.supplies.items():
            meta = SUPPLIES_META.get(key)
            if meta and qty > 0:
                details.append({
                    'id': key,
                    'label': meta['label'],
                    'unit': meta['unit'],
                    'quantity': qty,
                })
        return details

    def validate_number_staff(self, value):
        if isinstance(value, bool) or value < 1 or value > 1000:
            raise serializers.ValidationError('Số thành viên phải từ 1 đến 1000.')
        return value

    def validate_vehicle_count(self, value):
        if isinstance(value, bool) or value > 1000:
            raise serializers.ValidationError('Số phương tiện tối đa là 1000.')
        return value

    def validate_specialties(self, value):
        if not isinstance(value, list) or any(v not in ALLOWED_SPECIALTIES for v in value):
            raise serializers.ValidationError('Chuyên môn không hợp lệ.')
        return list(dict.fromkeys(value))

    def validate_supplies(self, value):
        if isinstance(value, list):
            cleaned = []
            for key in value:
                if not isinstance(key, str) or not key.strip():
                    raise serializers.ValidationError("Tên/mã vật tư không hợp lệ.")
                item = key.strip()[:80]
                if item not in cleaned:
                    cleaned.append(item)
            return cleaned

        if not isinstance(value, dict):
            raise serializers.ValidationError('Danh sách vật tư phải là mảng mã vật tư hoặc đối tượng {mã: số_lượng}.')

        cleaned_supplies = {}
        for key, qty in value.items():
            if key not in SUPPLIES_META:
                raise serializers.ValidationError(f"Mã vật tư '{key}' không hợp lệ.")
            if isinstance(qty, bool) or not isinstance(qty, int) or qty < 0 or qty > MAX_SUPPLY_QUANTITY:
                raise serializers.ValidationError(
                    f"Số lượng của '{key}' phải là số nguyên từ 0 đến {MAX_SUPPLY_QUANTITY}."
                )
            # Chỉ giữ các vật tư được chọn (số lượng > 0)
            if qty > 0:
                cleaned_supplies[key] = qty

        return cleaned_supplies

    def validate(self, attrs):
        vehicle_count = (
            attrs['vehicle_count']
            if 'vehicle_count' in attrs
            else getattr(self.instance, 'vehicle_count', 0)
        )
        vehicle_type = (
            attrs['vehicle_type']
            if 'vehicle_type' in attrs
            else getattr(self.instance, 'vehicle_type', None)
        )

        if vehicle_count > 0 and not (vehicle_type and str(vehicle_type).strip()):
            raise serializers.ValidationError({
                'vehicle_type': 'Cần khai báo loại phương tiện khi số lượng phương tiện lớn hơn 0.'
            })

        return attrs