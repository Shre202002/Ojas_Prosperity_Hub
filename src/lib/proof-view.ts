'use client';

/** Opens a stored proof screenshot through our own API (auth header + access check) in a new tab. Default: a withdrawal transfer proof. */
export async function openProof(id: string, endpoint = '/api/withdrawals/proof') {
  const popup = window.open('', '_blank'); // open synchronously so popup blockers allow it
  try {
    const res = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not open the proof.');
    const url = URL.createObjectURL(await res.blob());
    if (popup) popup.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    popup?.close();
    throw error;
  }
}
