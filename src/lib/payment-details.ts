// Server-only. The company's payment details come from environment variables (set them in .env locally and in the host's
// environment settings), so they can be changed without touching the code. The QR image itself is stored encrypted (see /api/payment-qr).
export type CompanyPayment = {
  payeeName: string;
  upiId: string;
  bank: { bankName: string; branch: string; accountNumber: string; accountType: string; ifsc: string; micr: string };
};

export function getCompanyPayment(): CompanyPayment {
  const env = (key: string) => (process.env[key] || '').trim();
  return {
    payeeName: env('PAYMENT_PAYEE_NAME'),
    upiId: env('PAYMENT_UPI_ID'),
    bank: {
      bankName: env('PAYMENT_BANK_NAME'),
      branch: env('PAYMENT_BANK_BRANCH'),
      accountNumber: env('PAYMENT_ACCOUNT_NUMBER'),
      accountType: env('PAYMENT_ACCOUNT_TYPE'),
      ifsc: env('PAYMENT_IFSC'),
      micr: env('PAYMENT_MICR'),
    },
  };
}
