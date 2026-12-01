/** Company payment details printed on page 36 of the business-plan brochure. The Super Admin can override the QR, UPI ID and payee in Payment Verification. */
export const COMPANY_PAYMENT = {
  payeeName: 'SHRI JAYA AYUR NEURO PVT LTD',
  upiId: 'SBIBHIM.INSTANT58513160373446179@sbipay',
  qrImage: '/assets/payment-qr.png',
  bank: {
    bankName: 'State Bank of India',
    branch: 'Indira Gandhi Nagar, Jaipur',
    accountNumber: '45607419532',
    accountType: 'Current account',
    ifsc: 'SBIN0061317',
    micr: '302002083',
  },
} as const;
