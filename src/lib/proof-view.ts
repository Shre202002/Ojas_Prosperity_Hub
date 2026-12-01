'use client';

/** Opens a transfer proof screenshot through our own API (auth header + access check) in a new tab. */
export async function openProof(withdrawalId: string) {
  const popup = window.open('', '_blank'); // open synchronously so popup blockers allow it
  try {
    const res = await fetch(`/api/withdrawals/proof?id=${encodeURIComponent(withdrawalId)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('sjapl_session_token') || ''}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not open the proof.');
    const url = URL.createObjectURL(await res.blob());
    if (popup) popup.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    popup?.close();
    throw error;
  }
}
