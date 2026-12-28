import { useMemo, useState, type ReactNode } from "react";
import L from "leaflet";
import { Marker, Polyline, Tooltip, useMap, useMapEvents } from "react-leaflet";
import { layoutPoints, type MapPoint, type PlacedPoint } from "../utils/mapLayout";

const createClusterIcon = (icon: string, color: string, count: number) =>
  L.divIcon({
    className: "custom-leaflet-div-icon",
    html: `<div style="width: 50px; height: 28px; border-radius: 9999px; background-color: #FFFFFF; border: 3px solid ${color}; display: flex; align-items: center; justify-content: center; gap: 3px; color: #0F172A; font-size: 12px; font-weight: 900; box-shadow: 0 2px 6px rgba(0,0,0,0.35); cursor: pointer;"><span>${icon}</span><span>${count > 99 ? "99+" : count}</span></div>`,
    iconSize: [50, 28],
    iconAnchor: [25, 14],
  });

// Nhãn gom các ký hiệu cùng loại khi thu nhỏ bản đồ, ví dụ "🎯 3". Bấm để phóng to.
export function ClusterMarker({ point, label }: { point: PlacedPoint; label: string }) {
  const map = useMap();
  const zoomIn = () => {
    const bounds = L.latLngBounds(point.members.map((m) => [m.lat, m.lng] as [number, number]));
    const zoom = Math.min(16, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, L.point(80, 80))));
    map.flyTo(bounds.getCenter(), zoom, { duration: 0.8 });
  };
  return (
    <Marker
      position={[point.lat, point.lng]}
      icon={createClusterIcon(point.icon, point.color, point.members.length)}
      eventHandlers={{ click: zoomIn }}
    >
      <Tooltip direction="top" offset={[0, -14]}>
        <span className="font-bold text-xs">{point.members.length} {label} — bấm để phóng to</span>
      </Tooltip>
    </Marker>
  );
}

// Tự theo dõi mức zoom, vẽ các cụm và trả vị trí của từng điểm đứng riêng cho `children`.
// Điểm đã nằm trong cụm thì không có trong Map.
export default function MapLayout({
  points,
  labels,
  children,
}: {
  points: MapPoint[];
  labels: Record<string, string>;
  children: (singles: Map<string, PlacedPoint>) => ReactNode;
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const placed = useMemo(() => layoutPoints(points, zoom), [points, zoom]);
  const clusters = placed.filter((p) => p.members.length > 1);
  const singles = placed.filter((p) => p.members.length === 1);
  return (
    <>
      {singles.filter((p) => p.isOffset).map((p) => (
        <Polyline
          key={`line-${p.key}`}
          positions={[[p.origLat, p.origLng], [p.lat, p.lng]]}
          pathOptions={{ color: p.color, weight: 1.5, dashArray: "3, 3", opacity: 0.8 }}
        />
      ))}
      {clusters.map((p) => <ClusterMarker key={p.key} point={p} label={labels[p.kind]} />)}
      {children(new Map(singles.map((p) => [p.key, p])))}
    </>
  );
}
