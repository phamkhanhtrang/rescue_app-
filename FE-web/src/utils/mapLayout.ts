// Sắp xếp ký hiệu bản đồ theo điểm ảnh để không chồng lên nhau ở mọi mức zoom.
// Bản tương ứng trên app: FE-app/src/utils/mapLayout.js — sửa một bên thì sửa cả hai.

export interface MapPoint {
  id: string;
  kind: string;
  lat: number;
  lng: number;
  icon: string;
  color: string;
  rank: number; // cụm lấy màu của điểm có rank cao nhất
  width?: number; // kích thước ký hiệu trên màn hình (px)
  height?: number;
  anchored?: boolean; // đứng yên đúng tọa độ, ký hiệu khác phải tránh ra (tâm vùng)
  alwaysSingle?: boolean; // không bao giờ gom, vd. đội đang cần hỗ trợ
}

export interface PlacedPoint extends MapPoint {
  key: string;
  members: MapPoint[];
  origLat: number;
  origLng: number;
  isOffset: boolean;
}

export const CLUSTER_MAX_ZOOM = 15; // từ mức này trở lên thì hiện từng điểm
const CLUSTER_RADIUS = 90;
const PIN_SIZE = 32;
const CLUSTER_WIDTH = 54;
const CLUSTER_HEIGHT = 32;
const MAX_PASSES = 300;

const project = (lat: number, lng: number, scale: number) => {
  const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return { x: (lng * scale) / 360, y: (-y * scale) / (2 * Math.PI) };
};

const unproject = (x: number, y: number, scale: number) => ({
  lng: (x * 360) / scale,
  lat: (Math.atan(Math.exp((-y * 2 * Math.PI) / scale)) * 360) / Math.PI - 90,
});

export function layoutPoints(points: MapPoint[], zoom: number): PlacedPoint[] {
  const scale = 256 * 2 ** zoom;
  const groups: { x: number; y: number; members: MapPoint[] }[] = [];

  // 1. Gom các điểm cùng loại ở gần nhau
  // Điểm cố định xếp trước theo rank: cụm nằm đúng tâm của vùng nghiêm trọng nhất
  const ordered = [
    ...points.filter((p) => p.anchored).sort((a, b) => b.rank - a.rank),
    ...points.filter((p) => !p.anchored),
  ];
  for (const point of ordered) {
    const { x, y } = project(point.lat, point.lng, scale);
    const near = zoom < CLUSTER_MAX_ZOOM && !point.alwaysSingle
      ? groups.find((g) => g.members[0].kind === point.kind && !g.members[0].alwaysSingle
        && Math.hypot(g.x - x, g.y - y) < Math.max(CLUSTER_RADIUS, point.anchored ? point.width ?? 0 : 0))
      : undefined;
    if (near) {
      const n = near.members.length;
      if (!point.anchored) {
        near.x = (near.x * n + x) / (n + 1);
        near.y = (near.y * n + y) / (n + 1);
      }
      near.members.push(point);
    } else {
      groups.push({ x, y, members: [point] });
    }
  }

  // 2. Đẩy các ký hiệu còn đè lên nhau ra xa, theo hướng tốn ít khoảng cách nhất
  const boxes = groups.map((g) => {
    const single = g.members.length === 1;
    return {
      ...g,
      anchored: Boolean(g.members[0].anchored),
      ox: g.x,
      oy: g.y,
      w: single ? g.members[0].width ?? PIN_SIZE : CLUSTER_WIDTH,
      h: single ? g.members[0].height ?? PIN_SIZE : CLUSTER_HEIGHT,
    };
  });
  // Điểm trùng hẳn tọa độ được rải theo hình xoắn ốc trước khi đẩy, nếu không sẽ dạt thành một hàng dài
  const stacked = new Map<string, number>();
  for (const box of boxes) {
    const spot = `${Math.round(box.ox)}:${Math.round(box.oy)}`;
    const n = stacked.get(spot) ?? 0;
    stacked.set(spot, n + 1);
    if (box.anchored) continue;
    box.x += 14 * Math.sqrt(n) * Math.cos(n * 2.4);
    box.y += 14 * Math.sqrt(n) * Math.sin(n * 2.4);
  }
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = (a.w + b.w) / 2 - Math.abs(dx);
        const overlapY = (a.h + b.h) / 2 - Math.abs(dy);
        if (overlapX <= 0.5 || overlapY <= 0.5) continue;
        moved = true;
        // Phần dịch chuyển của a và b; chỉ khi cả hai cùng cố định mà vẫn đè nhau thì mới đẩy cả hai
        const shareA = a.anchored === b.anchored ? 0.5 : a.anchored ? 0 : 1;
        if (overlapX < overlapY) {
          const push = overlapX * (dx < 0 ? -1 : 1);
          a.x -= push * shareA;
          b.x += push * (1 - shareA);
        } else {
          const push = overlapY * (dy < 0 ? -1 : 1);
          a.y -= push * shareA;
          b.y += push * (1 - shareA);
        }
      }
    }
    if (!moved) break;
  }

  return boxes.map(({ x, y, ox, oy, members }) => {
    const top = members.reduce((best, m) => (m.rank > best.rank ? m : best));
    const single = members.length === 1;
    const orig = single ? members[0] : unproject(ox, oy, scale);
    const shift = Math.hypot(x - ox, y - oy);
    const shown = shift > 0 ? unproject(x, y, scale) : orig;
    return {
      ...top,
      key: single ? `${top.kind}:${top.id}` : `cluster:${top.kind}:${members[0].id}`,
      icon: members.every((m) => m.icon === top.icon) ? top.icon : "⚠️",
      members,
      lat: shown.lat,
      lng: shown.lng,
      origLat: orig.lat,
      origLng: orig.lng,
      isOffset: shift > 6, // lệch đủ xa để cần đường nối về vị trí thật
    };
  });
}
