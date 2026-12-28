import L from "leaflet";
import { getSosVerification } from "../constants/symbols";

// Điểm SOS dùng chung cho mọi bản đồ admin: hình thoi 28px, màu theo trạng thái xác minh.
export const createSosDivIcon = (verificationStatus?: string | null) => {
  const { hex, glyph } = getSosVerification(verificationStatus);
  return L.divIcon({
    className: "custom-leaflet-div-icon",
    html: `
      <div style="position: relative; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;">
        <div style="width: 24px; height: 24px; border-radius: 7px; transform: rotate(45deg); background-color: ${hex}; border: 2px solid #FFFFFF; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(0,0,0,0.35); cursor: pointer;">
          <span style="transform: rotate(-45deg); color: #FFFFFF; font-size: 9px; font-weight: 900; line-height: 1;">${glyph}</span>
        </div>
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
};

// Tâm vùng sự cố: tròn, 🎯 hoặc ✓.
export const createZonePinIcon = (hex: string, icon: string) =>
  L.divIcon({
    className: "custom-leaflet-div-icon",
    html: `<div style="width: 26px; height: 26px; border-radius: 50%; background-color: ${hex}; border: 2px solid #FFFFFF; display: flex; align-items: center; justify-content: center; color: #FFFFFF; font-size: 13px; font-weight: 900; box-shadow: 0 2px 6px rgba(0,0,0,0.35); cursor: pointer;">${icon}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -13],
  });
