// Pure (no database): the server and the conversion popup use the same function, so the preview always equals what is credited.
export const CONVERSION_FEES = [
  { key: 'admin', label: 'Admin charge, system & courier facility', rate: 0.10 },
  { key: 'tds', label: 'TDS deposited with the government against your PAN', rate: 0.02 },
  { key: 'ebs', label: 'EBS, Emergency Backup Fund', rate: 0.03 },
] as const;

export const MAX_TRANSFER_INR = 2500;
export const TRANSFER_LOCK_HOURS = 12;

const round2 = (value: number) => Math.round(value * 100) / 100;

export type FeeBreakdown = { gross: number; lines: { key: string; label: string; rate: number; amount: number }[]; totalFee: number; net: number };

export function feeBreakdown(grossInr: number): FeeBreakdown {
  const gross = round2(grossInr);
  const lines = CONVERSION_FEES.map((fee) => ({ key: fee.key as string, label: fee.label as string, rate: fee.rate, amount: round2(gross * fee.rate) }));
  const totalFee = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  return { gross, lines, totalFee, net: round2(gross - totalFee) };
}
