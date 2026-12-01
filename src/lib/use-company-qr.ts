'use client';

import { useEffect, useState } from 'react';

/** Loads the encrypted company QR through our API (needs the session header, so it cannot be a plain <img src>) and exposes an object URL. */
export function useCompanyQr() {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, objectUrl = '';
    fetch('/api/payment-qr', { headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` }, cache: 'no-store' })
      .then((res) => { if (!res.ok) throw new Error('unavailable'); return res.blob(); })
      .then((blob) => { objectUrl = URL.createObjectURL(blob); if (live) setUrl(objectUrl); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, []);
  return { url, failed };
}

export type CompanyPaymentDetails = { payeeName: string; upiId: string; bank: { bankName: string; branch: string; accountNumber: string; accountType: string; ifsc: string; micr: string } };

/** The company's bank and UPI details (served from the server's environment variables). */
export function useCompanyPayment() {
  const [details, setDetails] = useState<CompanyPaymentDetails | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/payment-details', { headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` }, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (live && json?.data) setDetails(json.data); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return details;
}
