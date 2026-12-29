import { isBleSos } from './bleSos';

export type SosOriginKind = 'CROWD' | 'ACCOUNT' | 'GUEST';

export interface SosOriginMeta {
  kind: SosOriginKind;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

/** Phân loại nguồn gốc SOS để Admin dễ phân biệt: Tài khoản đã đăng nhập, Khách vãng lai hay Crowd/Cộng đồng. */
export function getSosOriginMeta(sos: any): SosOriginMeta {
  const emergency = String(sos?.emergency_type || '').toLowerCase();
  const locSource = String(sos?.location_source || '').toUpperCase();
  const signalType = String(sos?.signal_type || '').toUpperCase();
  const aiSource = String(sos?.ai_analysis?.source_type || '').toUpperCase();

  const isCrowd =
    locSource === 'CROWDSOURCING' ||
    signalType === 'CROWD' ||
    aiSource === 'CRAWLER' ||
    emergency.includes('crowd') ||
    emergency.includes('cộng đồng') ||
    emergency.includes('crawler');

  if (isCrowd) {
    return {
      kind: 'CROWD',
      label: 'Cộng đồng',
      shortLabel: 'Cộng đồng',
      badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
    };
  }

  if (isBleSos(sos)) {
    const known = Boolean(sos?.citizen || sos?.citizen_name);
    const sender = known ? 'đã đăng nhập' : sos?.contact_name || sos?.contact_phone ? 'khách' : 'chưa rõ người gửi';
    return {
      kind: known ? 'ACCOUNT' : 'GUEST',
      label: `Phao Bluetooth (${sender})`,
      shortLabel: known ? 'Tài khoản' : sender === 'khách' ? 'Khách' : 'Chưa rõ người gửi', // cạnh đó đã có nhãn BLE
      badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
    };
  }

  if (sos?.citizen || sos?.citizen_name) {
    return {
      kind: 'ACCOUNT',
      label: 'Đã đăng nhập',
      shortLabel: 'Tài khoản',
      badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
    };
  }

  return {
    kind: 'GUEST',
    label: 'Khách (chưa đăng nhập)',
    shortLabel: 'Khách',
    badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
  };
}
