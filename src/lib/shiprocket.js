// Shiprocket (courier aggregator) client. Credentials come from .env: SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD (an API user).
const S = require('./settings');
const SR = {}; const base = 'https://apiv2.shiprocket.in/v1/external';
SR.fetch = (...a) => fetch(...a);                    // replaceable in tests
let token = null, exp = 0;
SR.configured = () => !!(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD);
async function login(force) {
  if (!force && token && Date.now() < exp) return token;
  const r = await SR.fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: process.env.SHIPROCKET_EMAIL, password: process.env.SHIPROCKET_PASSWORD }), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) throw new Error(j.message || 'Shiprocket login failed. Check the API user email and password.');
  token = j.token; exp = Date.now() + 8 * 24 * 3600e3; return token;
}
async function call(method, path, body, retry = true) {
  const t = await login();
  const r = await SR.fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  if (r.status === 401 && retry) { token = null; return call(method, path, body, false); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || (j.errors ? JSON.stringify(j.errors) : 'Shiprocket request failed (' + r.status + ')'));
  return j;
}
SR.ping = () => login(true).then(() => true);
SR.serviceability = (pickup, delivery, weight, cod) => call('GET', `/courier/serviceability/?pickup_postcode=${encodeURIComponent(pickup)}&delivery_postcode=${encodeURIComponent(delivery)}&weight=${weight}&cod=${cod ? 1 : 0}`);
const pad = n => String(n).padStart(2, '0');
SR.buildOrder = (o, items) => {
  let a = {}; try { a = JSON.parse(o.address || '{}'); } catch (e) { }
  const parts = String(o.name || 'Customer').trim().split(/\s+/), first = parts.shift() || 'Customer', last = parts.join(' ');
  const rs = p => Math.round((p || 0)) / 100, d = new Date();
  const paid = o.payment_status === 'paid';
  return {
    order_id: o.ref, order_date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
    pickup_location: S('sr_pickup') || 'Primary', comment: o.notes || '',
    billing_customer_name: first, billing_last_name: last || '.', billing_address: a.line1 || '', billing_address_2: [a.line2, a.landmark].filter(Boolean).join(', '),
    billing_city: a.city || '', billing_pincode: String(a.pincode || ''), billing_state: a.state || '', billing_country: a.country || 'India', billing_email: o.email || '', billing_phone: String(o.phone || '').replace(/\D/g, '').slice(-10),
    shipping_is_billing: true,
    order_items: items.map(i => ({ name: i.name, sku: i.sku || String(i.pid || i.name).slice(0, 40), units: i.qty || 1, selling_price: rs(i.unit), discount: '', tax: '', hsn: '' })),
    payment_method: paid ? 'Prepaid' : 'COD', shipping_charges: rs(o.shipping), giftwrap_charges: 0, transaction_charges: 0, total_discount: rs(o.discount), sub_total: rs(o.total - (o.shipping || 0) + (o.discount || 0)) ,
    length: +S('sr_length') || 12, breadth: +S('sr_breadth') || 10, height: +S('sr_height') || 4, weight: +S('sr_weight') || 0.3
  };
};
SR.createOrder = (o, items) => call('POST', '/orders/create/adhoc', SR.buildOrder(o, items));
SR.assignAwb = (shipmentId, courierId) => call('POST', '/courier/assign/awb', courierId ? { shipment_id: shipmentId, courier_id: courierId } : { shipment_id: shipmentId });
SR.pickup = shipmentId => call('POST', '/courier/generate/pickup', { shipment_id: [shipmentId] });
SR.track = awb => call('GET', '/courier/track/awb/' + encodeURIComponent(awb));
SR.trackUrl = awb => 'https://shiprocket.co/tracking/' + encodeURIComponent(awb);
// Full flow used by the admin button: create -> AWB -> pickup. Returns what we need to store on the order.
SR.ship = async (o, items) => {
  const created = await SR.createOrder(o, items);
  if (!created.shipment_id) throw new Error(created.message || 'Shiprocket did not return a shipment id.');
  let awb = '', courier = '';
  try { const a = await SR.assignAwb(created.shipment_id); const d = a.response?.data || {}; awb = d.awb_code || ''; courier = d.courier_name || ''; } catch (e) { return { sr_order_id: String(created.order_id), sr_shipment_id: String(created.shipment_id), awb, courier, warn: 'Shipment created, but a courier could not be assigned automatically: ' + e.message + ' Open Shiprocket to pick a courier.' }; }
  let warn = ''; try { await SR.pickup(created.shipment_id); } catch (e) { warn = 'Courier assigned, but pickup could not be scheduled: ' + e.message; }
  return { sr_order_id: String(created.order_id), sr_shipment_id: String(created.shipment_id), awb, courier, warn };
};
// Map Shiprocket status text to our order status (null = no change)
SR.mapStatus = s => { s = String(s || '').toLowerCase(); if (/^delivered/.test(s)) return 'delivered'; if (/out for delivery|in transit|shipped|picked up|reached/.test(s)) return 'shipped'; if (/rto|return/.test(s)) return null; return null; };
module.exports = SR;
