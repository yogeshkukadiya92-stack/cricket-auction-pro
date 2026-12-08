import { useEffect, useState } from 'react';

export function useAuctionCountdown(deadlineAt?: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!deadlineAt) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 200);
    return () => window.clearInterval(interval);
  }, [deadlineAt]);

  return deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1000)) : null;
}
