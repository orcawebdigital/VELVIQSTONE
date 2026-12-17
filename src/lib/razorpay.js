const crypto = require('crypto');
const R = {};
R.configured = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
R.mode = () => (process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_live') ? 'live' : 'test';
R.keyId = () => process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID;
const auth = () => 'Basic ' + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
async function call(method, path, body) {
  const r = await fetch('https://api.razorpay.com/v1' + path, { method, headers: { Authorization: auth(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error?.description || 'Razorpay request failed'); return j;
}
R.createOrder = (amountPaise, receipt, notes = {}) => call('POST', '/orders', { amount: amountPaise, currency: 'INR', receipt, notes });
R.fetchPayment = id => call('GET', '/payments/' + id);
R.refund = (paymentId, amountPaise, notes = {}) => call('POST', `/payments/${paymentId}/refund`, { amount: amountPaise, notes });
R.ping = () => call('GET', '/orders?count=1');
R.orderPayments = id => call('GET', '/orders/' + id + '/payments');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
R.verifyPayment = (orderId, paymentId, signature) => safeEq(crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '').update(orderId + '|' + paymentId).digest('hex'), signature || '');
R.verifyWebhook = (rawBody, signature) => !!process.env.RAZORPAY_WEBHOOK_SECRET && safeEq(crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex'), signature || '');
module.exports = R;
