type ZoneSos = {
  emergency_type?: string | null;
  status: string;
  verification_status?: string | null;
};

const rescue = { label: "Cứu người", team: "Tìm kiếm và cứu nạn" };
const medical = { label: "Y tế", team: "Y tế" };
const supplies = { label: "Nhu yếu phẩm", team: "Hậu cần và tiếp tế" };
const fire = { label: "Hỏa hoạn", team: "Phòng cháy, chữa cháy" };
const evacuation = { label: "Sơ tán", team: "Hỗ trợ sơ tán" };
const offline = { label: "Cứu nạn ngoại tuyến BLE", team: rescue.team };
const other = { label: "Khác" };

type SosType = { label: string; team?: string };

const sosTypes = new Map<string, SosType>([
  ["RESCUE", rescue], ["CỨU NGƯỜI", rescue], ["CỨU HỘ KHẨN CẤP", rescue],
  ["MEDICAL", medical], ["Y TẾ", medical], ["Y TẾ KHẨN CẤP", medical],
  ["FOOD", supplies], ["SUPPLY", supplies], ["NHU YẾU PHẨM", supplies], ["THỰC PHẨM", supplies],
  ["FIRE", fire], ["HỎA HOẠN", fire],
  ["EVACUATION", evacuation], ["SƠ TÁN", evacuation],
  ["BLE", offline], ["CỨU NẠN NGOẠI TUYẾN BLE", offline],
  ["OTHER", other], ["KHÁC", other],
]);

export function getZoneSosTypes(value?: string | null): SosType[] {
  const types = value?.split(",").map(type => type.trim().normalize()).filter(Boolean) ?? [];
  return types.length ? types.map(type => sosTypes.get(type.toUpperCase()) ?? { label: type }) : [{ label: "Chưa phân loại" }];
}

export function isOpenZoneSos(sos: ZoneSos) {
  return ["PENDING", "ACKNOWLEDGED", "IN_PROGRESS"].includes(sos.status)
    && sos.verification_status !== "INCORRECT";
}

export function summarizeZoneSos(signals: ZoneSos[]) {
  const typeCounts = new Map<string, number>();
  const teamCounts = new Map<string, number>();
  let uncategorizedOpenCount = 0;

  for (const sos of signals) {
    const types = getZoneSosTypes(sos.emergency_type);
    for (const label of new Set(types.map(type => type.label))) {
      typeCounts.set(label, (typeCounts.get(label) ?? 0) + 1);
    }
    if (isOpenZoneSos(sos)) {
      const teams = new Set(types.flatMap(type => type.team ? [type.team] : []));
      for (const team of teams) {
        teamCounts.set(team, (teamCounts.get(team) ?? 0) + 1);
      }
      if (types.some(type => !type.team)) uncategorizedOpenCount += 1;
    }
  }

  return {
    typeCounts: [...typeCounts].sort((a, b) => b[1] - a[1]),
    teamCounts: [...teamCounts].sort((a, b) => b[1] - a[1]),
    uncategorizedOpenCount,
  };
}
