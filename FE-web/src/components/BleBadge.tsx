import { Bluetooth } from 'lucide-react';
import { isBleSos } from '../utils/bleSos';

/** Nhãn nhận biết SOS gửi qua phao Bluetooth. Nền đậm trung tính để không lẫn với màu mức độ, trạng thái. */
export default function BleBadge({ sos }: { sos: any }) {
  if (!isBleSos(sos)) return null;
  return (
    <span
      title="SOS gửi qua phao Bluetooth khi mất mạng"
      className="mr-1.5 inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 align-middle text-xs font-bold leading-none text-white"
    >
      <Bluetooth size={12} aria-hidden="true" /> BLE
    </span>
  );
}
