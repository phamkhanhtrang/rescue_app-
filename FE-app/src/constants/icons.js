// Tên icon (MaterialCommunityIcons) dùng trong thẻ, nút và danh sách.
// Ký hiệu ghim trên bản đồ vẫn lấy từ constants/symbols.js để giống trang admin.
export const EMERGENCY_ICON_NAME = {
  RESCUE: 'alarm-light-outline',
  EVACUATION: 'alarm-light-outline',
  MEDICAL: 'medical-bag',
  FOOD: 'silverware-fork-knife',
  SUPPLY: 'silverware-fork-knife',
  FIRE: 'fire',
  BLE: 'bluetooth',
};

export const getEmergencyIconName = (type) =>
  EMERGENCY_ICON_NAME[String(type || '').toUpperCase()] || 'information-outline';

const HAZARD_ICON_NAME = {
  FLOOD: 'waves',
  FALLEN_TREE: 'tree-outline',
  LANDSLIDE: 'landslide-outline',
  POWER_LINE: 'flash',
  ROAD_BLOCKED: 'boom-gate-outline',
};

export const getHazardIconName = (type) => HAZARD_ICON_NAME[type] || 'alert-outline';

export const TEAM_ICON_NAME = 'lifebuoy';
export const ZONE_ICON_NAME = 'target';
