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
      label: 'Crowd / Cộng đồng',
      shortLabel: '🌐 Crowd',
      badgeClass: 'bg-purple-100 text-purple-800 border border-purple-300',
    };
  }

  if (sos?.citizen || sos?.citizen_name) {
    return {
      kind: 'ACCOUNT',
      label: 'Đã đăng nhập',
      shortLabel: '👤 Tài khoản',
      badgeClass: 'bg-sky-100 text-sky-800 border border-sky-300',
    };
  }

  return {
    kind: 'GUEST',
    label: 'Khách (Chưa ĐN)',
    shortLabel: '🕵️ Khách',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-300',
  };
}
