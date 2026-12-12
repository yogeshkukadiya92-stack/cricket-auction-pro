const pointsFormat = new Intl.NumberFormat('en-IN');
const lakhsFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const rupeeFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const dollarFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function formatAuctionPrice(amount, currency = 'INR') {
  const value = Number.isFinite(amount) ? amount : 0;
  if (currency === 'POINTS') return `${pointsFormat.format(value)} pts`;
  if (currency === 'LAKHS') return `₹${lakhsFormat.format(value / 100000)} lakh`;
  return (currency === 'USD' ? dollarFormat : rupeeFormat).format(value);
}
