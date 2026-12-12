import { useRef, useState } from 'react';

export default function usePendingAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = async task => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      return await task();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, run };
}
