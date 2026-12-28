import {
  getHazardIcon, getSeverity, getSosVerification, TEAM, ZONE,
} from '../constants/symbols';

// Chuyển dữ liệu API thành điểm cho layoutPoints, dùng chung cho bản đồ người dân và đội cứu hộ.
const VERIFICATION_RANK = ['INCORRECT', 'VERIFIED', 'CHECKING', 'UNVERIFIED'];
const SEVERITY_RANK = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const isMapPointValid = ({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

export const zoneToPoint = (zone) => ({
  id: String(zone.id),
  kind: 'zone',
  lat: parseFloat(zone.location_lat),
  lng: parseFloat(zone.location_lng),
  icon: ZONE.icon,
  color: getSeverity(zone.severity).color,
  rank: SEVERITY_RANK.indexOf(zone.severity),
  anchored: true,
});

export const sosToPoint = (sos) => {
  const status = sos.verification_status || 'UNVERIFIED';
  return {
    id: String(sos.id),
    kind: 'sos',
    lat: parseFloat(sos.location_lat),
    lng: parseFloat(sos.location_lng),
    icon: '🆘',
    color: getSosVerification(status).color,
    rank: VERIFICATION_RANK.indexOf(status),
    width: 38,
    height: 38,
  };
};

export const teamToPoint = (rescuer) => ({
  id: String(rescuer.id),
  kind: 'team',
  lat: parseFloat(rescuer.rescuer_profile?.current_lat),
  lng: parseFloat(rescuer.rescuer_profile?.current_lng),
  icon: TEAM.icon,
  color: TEAM.color,
  rank: 0,
  width: 36,
  height: 36,
});

export const getReportRoad = (report) => {
  const road = (Array.isArray(report.road_geometry) ? report.road_geometry : [])
    .map((pt) => ({
      latitude: parseFloat(Array.isArray(pt) ? pt[0] : pt.lat),
      longitude: parseFloat(Array.isArray(pt) ? pt[1] : pt.lng),
    }))
    .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  return road.length >= 2 ? road : [];
};

export const reportToPoint = (report) => {
  const road = getReportRoad(report);
  const middle = road[Math.floor(road.length / 2)];
  const [color, rank] = report.status === 'CLEARED' ? ['#16A34A', 0]
    : report.status === 'RECEDING' ? ['#D97706', 1]
      : report.status === 'VERIFIED' || report.is_verified ? ['#DC2626', 3] : ['#EA580C', 2];
  return {
    id: String(report.id),
    kind: 'report',
    lat: middle ? middle.latitude : parseFloat(report.location_lat),
    lng: middle ? middle.longitude : parseFloat(report.location_lng),
    icon: getHazardIcon(report.hazard_type),
    color,
    rank,
    width: 44, // gồm cả số lượt vote
    height: 40,
  };
};
