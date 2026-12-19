const express = require('express'), router = express.Router();
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), Shop = require('../lib/shop'), R = require('../lib/razorpay');
const A = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const methods = () => ({ razorpay: S('razorpay_enabled') === '1' && R.configured(), whatsapp: S('whatsapp_enabled') === '1', cod: S('cod_enabled') === '1' });
const mine = (req, o) => o && (req.user?.id === o.user_id || (req.session.orders || []).includes(o.ref));
router.get('/', (req, res) => {
  if (!(req.session.cart || []).length) return res.redirect('/cart');
  if (!req.user && S('guest_checkout') !== '1') { res.flash('err', 'Please sign in to continue to checkout.'); req.session.next = '/checkout'; return res.redirect('/account/login'); }
  const t = Shop.totals(req.session.cart, req.session.coupon, req.user, req.user?.email); if (t.couponError) delete req.session.coupon;
  const addrs = req.user ? db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC,id').all(req.user.id) : [];
  res.page('checkout', { t, addrs, m: methods(), pre: req.query.pay, form: req.session.form || {}, seo: { title: 'Checkout | VELVIQSTONE', noindex: true } });
});
router.post('/', A(async (req, res) => {
  const b = req.body, m = methods(); const method = b.method;
  const back = msg => { req.session.form = b; res.flash('err', msg); return res.redirect('/checkout' + (method ? '?pay=' + method : '')); };
  if (!['cod','whatsapp','razorpay'].includes(method) || !m[method]) return back('Please choose an available payment option.');
  if (!req.user && S('guest_checkout') !== '1') return res.redirect('/account/login');
  const need = ['name', 'email', 'phone', 'line1', 'city', 'state', 'pincode']; for (const k of need) if (!String(b[k] || '').trim()) return back('Please fill in all required fields.');
  if (!/^\S+@\S+\.\S+$/.test(b.email)) return back('Please enter a valid email address.');
  if (!/^[6-9]\d{9}$/.test(String(b.phone).replace(/\D/g, '').slice(-10))) return back('Please enter a valid 10-digit Indian mobile number.');
  if (!/^[1-9]\d{5}$/.test(String(b.pincode).trim())) return back('Please enter a valid 6-digit PIN code.');
  if (!U.states.includes(b.state)) return back('Please select your state.');
  if (!b.terms) return back('Please accept the Terms & Conditions and policies to place your order.');
  const f = { name: b.name.trim().slice(0, 80), email: b.email.trim().toLowerCase(), phone: '+91' + String(b.phone).replace(/\D/g, '').slice(-10), alt_phone: String(b.alt_phone || '').slice(0, 20), notes: String(b.notes || '').slice(0, 500),
    address: { line1: b.line1.trim().slice(0, 150), line2: String(b.line2 || '').slice(0, 150), landmark: String(b.landmark || '').slice(0, 100), city: b.city.trim().slice(0, 60), state: b.state, pincode: b.pincode.trim(), country: 'India' } };
  let order; try { order = Shop.createOrder(req.session.cart, req.session.coupon, req.user, f, method); } catch (e) { return back(e.message); }
  if (b.marketing) db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(f.email);
  if (b.save_address && req.user) db.prepare('INSERT INTO addresses(user_id,label,name,phone,line1,line2,landmark,city,state,pincode,is_default) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(req.user.id, 'Home', f.name, f.phone, f.address.line1, f.address.line2, f.address.landmark, f.address.city, f.address.state, f.address.pincode, db.prepare('SELECT COUNT(*) n FROM addresses WHERE user_id=?').get(req.user.id).n ? 0 : 1);
  req.session.orders = [...(req.session.orders || []), order.ref]; req.session.cart = []; delete req.session.coupon; delete req.session.form; if (req.user) db.prepare('UPDATE users SET cart_json=? WHERE id=?').run('[]', req.user.id);
  U.mail(S('email'), `New order ${order.ref}`, `<p>New ${method} order ${order.ref} for ${U.rupees(order.total)} from ${U.esc(f.name)} (${U.esc(f.phone)}).</p>`);
  if (method === 'razorpay') {
    try { const ro = await R.createOrder(order.total, order.ref, { order_ref: order.ref }); db.prepare('UPDATE orders SET rzp_order_id=? WHERE id=?').run(ro.id, order.id); return res.redirect('/checkout/pay/' + order.ref); }
    catch (e) { Shop.setStatus(order.id, 'cancelled', 'Could not start online payment: ' + e.message, 'system'); return back('We could not start the online payment. Please try again or choose another option.'); }
  }
  U.mail(f.email, `Order received: ${order.ref}`, `<p>Hi ${U.esc(f.name)}, we have received your order <b>${order.ref}</b> (${U.rupees(order.total)}). ${method === 'whatsapp' ? 'Please send your order on WhatsApp so we can confirm it.' : 'We will confirm it shortly.'}</p>`);
  res.redirect(method === 'whatsapp' ? '/checkout/whatsapp/' + order.ref : '/order-success?ref=' + order.ref);
}));
router.get('/whatsapp/:ref', (req, res, next) => { const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(req.params.ref); if (!mine(req, o)) return next(); const text = Shop.waMessage(o); res.page('whatsapp-order', { o, text, link: U.waLink(text), seo: { title: 'Send your order on WhatsApp | VELVIQSTONE', noindex: true } }); });
router.get('/pay/:ref', (req, res, next) => { const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(req.params.ref); if (!mine(req, o) || !o.rzp_order_id || o.payment_status === 'paid') return o?.payment_status === 'paid' ? res.redirect('/order-success?ref=' + o.ref) : next();
  if (o.status === 'cancelled') return res.redirect('/payment-failed?ref=' + o.ref); res.page('pay', { o, key: R.keyId(), seo: { title: 'Secure Payment | VELVIQSTONE', noindex: true } }); });
router.post('/verify', A(async (req, res) => {
  const { ref, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body; const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(String(ref || '')); if (!mine(req, o) || o.rzp_order_id !== razorpay_order_id) return res.status(400).json({ error: 'Invalid order' });
  if (!R.verifyPayment(razorpay_order_id, razorpay_payment_id, razorpay_signature)) { db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(o.id, o.status, 'Payment signature could not be verified.', 0, 'system'); return res.status(400).json({ error: 'Payment could not be verified', redirect: '/payment-failed?ref=' + o.ref }); }
  const pay = await R.fetchPayment(razorpay_payment_id).catch(() => null);
  if (!pay || pay.order_id !== o.rzp_order_id || pay.amount !== o.total || !['captured', 'authorized'].includes(pay.status)) return res.status(400).json({ error: 'Payment status could not be confirmed', redirect: '/payment-failed?ref=' + o.ref });
  db.prepare('INSERT INTO payments(order_id,rzp_order_id,rzp_payment_id,event_id,status,amount,method,raw) VALUES(?,?,?,?,?,?,?,?)').run(o.id, o.rzp_order_id, pay.id, 'verify:' + pay.id, 'verified:' + pay.status, pay.amount, pay.method || '', JSON.stringify({ id: pay.id, status: pay.status, method: pay.method })); 
  Shop.markPaid(o.id, pay.id, 'Payment verified on server (Razorpay).'); res.json({ ok: true, redirect: '/order-success?ref=' + o.ref });
}));
router.post('/failed', (req, res) => { const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(String(req.body.ref || '')); if (mine(req, o)) db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(o.id, o.status, 'Payment attempt failed or was cancelled.', 1, 'customer'); res.json({ redirect: '/payment-failed?ref=' + (o?.ref || '') }); });
module.exports = router;
// success / failed pages are mounted at root through these small routers
const root = express.Router();
root.get('/order-success', (req, res, next) => { const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(String(req.query.ref || '')); if (!mine(req, o)) return next(); res.page('order-success', { o, items: JSON.parse(o.items), addr: JSON.parse(o.address), waLink: o.payment_method === 'whatsapp' ? U.waLink(Shop.waMessage(o)) : null, seo: { title: 'Order Confirmation | VELVIQSTONE', noindex: true } }); });
root.get('/payment-failed', (req, res) => { const o = db.prepare('SELECT * FROM orders WHERE ref=?').get(String(req.query.ref || '')); const own = mine(req, o) ? o : null; res.page('payment-failed', { o: own, canRetry: own && own.rzp_order_id && own.payment_status !== 'paid' && own.status === 'pending_payment', seo: { title: 'Payment Failed | VELVIQSTONE', noindex: true } }); });
module.exports.root = root;
