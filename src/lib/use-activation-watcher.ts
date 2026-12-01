'use client';

import { useEffect } from 'react';
import { apiRequest } from '@/lib/app-auth';

/** While an account waits for verification, ask the server every 30 s whether it has been activated; `onActivated` fires once when it has. */
export function useActivationWatcher(enabled: boolean, onActivated: () => void, memberId?: string) {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const check = () => apiRequest(`/api/network/status${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`).then((r) => { if (!stopped && r.activated) { stopped = true; onActivated(); } }).catch(() => undefined);
    const t = setInterval(check, 30_000);
    return () => { stopped = true; clearInterval(t); };
  }, [enabled, memberId]); // eslint-disable-line react-hooks/exhaustive-deps
}
