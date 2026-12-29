// Tính toán cho màn dẫn đường, không phụ thuộc React để kiểm thử được.

const M_PER_DEG = 111320;

// Đổi sang mét quanh một điểm gốc; đủ chính xác trong phạm vi vài chục km.
const toXY = (lat, lng, origin) => ({
  x: (lng - origin.lng) * M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180),
  y: (lat - origin.lat) * M_PER_DEG,
});

const distanceToSegment = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

export const metersBetween = (a, b) => {
  const p = toXY(b.latitude, b.longitude, { lat: a.latitude, lng: a.longitude });
  return Math.hypot(p.x, p.y);
};

const GROUP_METERS = 250;
const TARGET_METERS = 60;

/**
 * Máy chủ trả mỗi đoạn đường ngập thành nhiều vòng tròn chồng nhau. Gom các vòng ở gần nhau
 * thành một điểm cảnh báo, và cho biết tuyến đường có đi qua điểm đó không.
 * SOS tại chính điểm đến không tính là vật cản.
 */
export function groupHazards(hazards, path, target) {
  const origin = { lat: target.latitude, lng: target.longitude };
  const line = path.map(p => toXY(p.latitude, p.longitude, origin));
  const items = (hazards || [])
    .map(h => ({ lat: Number(h.lat), lng: Number(h.lng), radius: Number(h.radius) || 120, severity: Number(h.severity) || 1 }))
    .filter(h => Number.isFinite(h.lat) && Number.isFinite(h.lng))
    .map(h => {
      const p = toXY(h.lat, h.lng, origin);
      let routeDistance = Infinity;
      for (let i = 1; i < line.length; i++) {
        routeDistance = Math.min(routeDistance, distanceToSegment(p, line[i - 1], line[i]));
      }
      return { ...h, ...p, routeDistance };
    })
    .filter(h => Math.hypot(h.x, h.y) > TARGET_METERS);

  const groups = [];
  const left = new Set(items);
  for (const seed of items) {
    if (!left.delete(seed)) continue;
    const members = [seed];
    for (let i = 0; i < members.length; i++) {
      for (const other of [...left]) {
        if (Math.hypot(members[i].x - other.x, members[i].y - other.y) <= GROUP_METERS) {
          left.delete(other);
          members.push(other);
        }
      }
    }
    const pin = members.reduce((best, m) => (m.routeDistance < best.routeDistance ? m : best));
    groups.push({
      latitude: pin.lat,
      longitude: pin.lng,
      severity: Math.max(...members.map(m => m.severity)),
      onRoute: members.some(m => m.routeDistance <= m.radius),
    });
  }
  return groups;
}

const STEP_REACHED_METERS = 35;

// Bước rẽ sắp tới: bỏ qua các bước đã đi tới, không bao giờ lùi lại.
export function advanceStep(steps, index, position) {
  let next = index;
  while (
    next + 1 < steps.length && steps[next]?.location &&
    metersBetween(position, steps[next].location) <= STEP_REACHED_METERS
  ) next += 1;
  return next;
}
