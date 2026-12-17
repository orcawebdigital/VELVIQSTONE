const express = require('express'), router = express.Router(), bcrypt = require('bcryptjs');
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), Shop = require('../lib/shop'), Auth = require('../lib/auth');
const need = (req, res, next) => { if (!req.user) { req.session.next = req.originalUrl; return res.redirect('/account/login'); } if (req.user.role !== 'customer' && false) return next(); next(); };
function loginUser(req, res, u) {
  const guest = req.session.cart || [], wish = req.session.wish || [], orders = req.session.orders;
  let saved = []; try { saved = JSON.parse(u.cart_json || '[]'); } catch (e) { }
  const merged = [...saved]; for (const g of guest) { const ex = merged.find(i => i.pid === g.pid && (i.vid || null) === (g.vid || null)); if (ex) ex.qty = Math.min(10, ex.qty + g.qty); else merged.push(g); }
  return new Promise(ok => req.session.regenerate(() => { req.session.uid = u.id; req.session.cart = merged; req.session.orders = orders; req.session.csrf = U.token(16); wish.forEach(w => db.prepare('INSERT OR IGNORE INTO wishlist VALUES(?,?)').run(u.id, w));
    db.prepare("UPDATE users SET last_login=datetime('now'), cart_json=? WHERE id=?").run(JSON.stringify(merged), u.id); ok(); }));
}
router.get('/login', (req, res) => res.page('account/login', { auth: Auth.methods(), seo: { title: 'Sign in | VELVIQSTONE', noindex: true } }));
router.post('/login', async (req, res) => {
  if (!Auth.methods().password) { res.flash('err', 'Password sign-in is turned off. Please use another sign-in option.'); return res.redirect('/account/login'); }
  const u = db.prepare("SELECT * FROM users WHERE email=? AND role='customer'").get(String(req.body.email || '').trim());
  if (!u || u.status !== 'active' || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash || '')) { res.flash('err', 'Incorrect email or password.'); return res.redirect('/account/login'); }
  const next = req.session.next; await loginUser(req, res, u); res.redirect(next && next.startsWith('/') ? next : '/account');
});

// ---------- passwordless sign-in: email OTP, email link, Google
const okEmail = e => /^\S+@\S+\.\S+$/.test(e) && e.length <= 120;
const done = async (req, res, r) => { if (r.error) { res.flash('err', r.error); return res.redirect('/account/login'); } const next = req.session.next; await loginUser(req, res, r.user); res.flash('ok', r.created ? 'Welcome to VELVIQSTONE! Your account is ready.' : 'Signed in. Welcome back!'); res.redirect(next && next.startsWith('/') ? next : '/account'); };
router.post('/otp/send', async (req, res) => {
  if (!Auth.methods().otp) return res.redirect('/account/login');
  const email = String(req.body.email || req.session.otpEmail || '').trim().toLowerCase();
  if (!okEmail(email)) { res.flash('err', 'Please enter a valid email address.'); return res.redirect('/account/login'); }
  if (!Auth.allowed(email, req.ip)) { res.flash('err', 'Too many sign-in requests. Please wait an hour and try again.'); return res.redirect('/account/login'); }
  const { value, mins } = Auth.issue('otp', email, req.ip);
  await U.mail(email, `Your ${S('brand_name')} sign-in code: ${value}`, `<div style="font-family:Arial,sans-serif;max-width:480px"><h2 style="margin:0 0 8px">Your sign-in code</h2><p style="font-size:34px;letter-spacing:10px;font-weight:700;margin:12px 0">${value}</p><p>Enter this code on the ${S('brand_name')} sign-in page. It works for ${mins} minutes and only once.</p><p style="color:#777">If you did not ask for this, you can ignore this email.</p></div>`);
  req.session.otpEmail = email; res.flash('ok', 'We sent a 6-digit code to ' + email + '.'); res.redirect('/account/otp');
});
router.get('/otp', (req, res) => { if (!req.session.otpEmail) return res.redirect('/account/login'); res.page('account/otp', { email: req.session.otpEmail, seo: { title: 'Enter your code | VELVIQSTONE', noindex: true } }); });
router.post('/otp/verify', async (req, res) => {
  const email = req.session.otpEmail; if (!email) return res.redirect('/account/login');
  if (!Auth.verifyOtp(email, req.body.code)) { res.flash('err', 'That code is not correct or has expired.'); return res.redirect('/account/otp'); }
  delete req.session.otpEmail; await done(req, res, Auth.userFor(email));
});
router.post('/magic/send', async (req, res) => {
  if (!Auth.methods().magic) return res.redirect('/account/login');
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!okEmail(email)) { res.flash('err', 'Please enter a valid email address.'); return res.redirect('/account/login'); }
  if (!Auth.allowed(email, req.ip)) { res.flash('err', 'Too many sign-in requests. Please wait an hour and try again.'); return res.redirect('/account/login'); }
  const { value, mins } = Auth.issue('magic', email, req.ip), link = `${res.locals.baseUrl}/account/magic/${value}`;
  await U.mail(email, `Your ${S('brand_name')} sign-in link`, `<div style="font-family:Arial,sans-serif;max-width:480px"><h2>Sign in to ${S('brand_name')}</h2><p><a href="${link}" style="display:inline-block;background:#d4a63a;color:#1a1405;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700">Sign in</a></p><p>This link works for ${mins} minutes and only once. If the button does not work, copy this address into your browser:<br>${link}</p><p style="color:#777">If you did not ask for this, you can ignore this email.</p></div>`);
  res.flash('ok', 'We emailed a sign-in link to ' + email + '. Open it on this device.'); res.redirect('/account/login');
});
router.get('/magic/:t', (req, res) => { if (!Auth.peekMagic(req.params.t)) { res.flash('err', 'This sign-in link has expired or was already used.'); return res.redirect('/account/login'); } res.page('account/magic', { t: req.params.t, seo: { title: 'Confirm sign-in | VELVIQSTONE', noindex: true } }); });
router.post('/magic/:t', async (req, res) => { const email = Auth.consumeMagic(req.params.t); if (!email) { res.flash('err', 'This sign-in link has expired or was already used.'); return res.redirect('/account/login'); } await done(req, res, Auth.userFor(email)); });
const gRedirect = res => `${res.locals.baseUrl}/account/google/callback`;
router.get('/google', (req, res) => {
  if (!Auth.methods().google) { res.flash('err', 'Google sign-in is not available right now.'); return res.redirect('/account/login'); }
  const g = Auth.googleUrl(gRedirect(res)); req.session.gstate = g.state; req.session.gnonce = g.nonce; res.redirect(g.url);
});
router.get('/google/callback', async (req, res) => {
  const { state, code, error } = req.query, st = req.session.gstate, nonce = req.session.gnonce; delete req.session.gstate; delete req.session.gnonce;
  if (error || !code || !st || !Auth.safeEq(st, state || '')) { res.flash('err', error === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in could not be verified. Please try again.'); return res.redirect('/account/login'); }
  try { const g = await Auth.googleExchange(String(code), gRedirect(res), nonce); await done(req, res, Auth.userFor(g.email, { name: g.name, googleId: g.sub, avatar: g.picture })); }
  catch (e) { console.error('google login', e.message); res.flash('err', 'Google sign-in failed. Please try again or use another option.'); res.redirect('/account/login'); }
});

router.get('/register', (req, res) => { if (S('registration_open') !== '1') return res.redirect('/account/login'); res.page('account/register', { auth: Auth.methods(), seo: { title: 'Create account | VELVIQSTONE', noindex: true } }); });
router.post('/register', async (req, res) => {
  const b = req.body, email = String(b.email || '').trim().toLowerCase();
  const err = !b.name ? 'Please enter your name.' : !/^\S+@\S+\.\S+$/.test(email) ? 'Please enter a valid email.' : String(b.password || '').length < 8 ? 'Password must be at least 8 characters.' : b.password !== b.password2 ? 'Passwords do not match.' : !b.terms ? 'Please accept the Terms & Privacy Policy.' : db.prepare('SELECT 1 FROM users WHERE email=?').get(email) ? 'An account with this email already exists. Please sign in.' : '';
  if (err) { res.flash('err', err); return res.redirect('/account/register'); }
  const token = U.token(20), smtp = U.smtpOn();
  const id = db.prepare('INSERT INTO users(name,email,phone,password_hash,verified,verify_token,marketing) VALUES(?,?,?,?,?,?,?)').run(b.name.trim().slice(0, 80), email, String(b.phone || '').slice(0, 20), bcrypt.hashSync(b.password, 11), smtp ? 0 : 1, smtp ? token : null, b.marketing ? 1 : 0).lastInsertRowid;
  if (b.marketing) db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(email);
  if (smtp) U.mail(email, 'Verify your VELVIQSTONE account', `<p>Welcome to VELVIQSTONE! <a href="${res.locals.baseUrl}/account/verify/${token}">Verify your email</a>.</p>`);
  await loginUser(req, res, db.prepare('SELECT * FROM users WHERE id=?').get(id)); res.flash('ok', smtp ? 'Welcome to VELVIQSTONE! Please check your email to verify your account.' : 'Welcome to VELVIQSTONE! Your account is ready.'); res.redirect('/account');
});
router.get('/verify/:t', (req, res) => { const u = db.prepare('SELECT id FROM users WHERE verify_token=?').get(req.params.t); if (u) { db.prepare('UPDATE users SET verified=1, verify_token=NULL WHERE id=?').run(u.id); res.flash('ok', 'Email verified. Thank you!'); } else res.flash('err', 'This verification link is invalid or already used.'); res.redirect('/account'); });
router.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));
router.get('/forgot', (req, res) => res.page('account/forgot', { seo: { title: 'Forgot password | VELVIQSTONE', noindex: true } }));
router.post('/forgot', (req, res) => { const u = db.prepare("SELECT * FROM users WHERE email=? AND role='customer'").get(String(req.body.email || '').trim());
  if (u) { const t = U.token(20); db.prepare('UPDATE users SET reset_token=?, reset_expires=? WHERE id=?').run(t, Date.now() + 3600e3, u.id); const link = `${res.locals.baseUrl}/account/reset/${t}`; if (!U.mail(u.email, 'Reset your VELVIQSTONE password', `<p><a href="${link}">Reset your password</a> (valid for 1 hour).</p>`) || !U.smtpOn()) console.log('[password reset link]', link); }
  res.flash('ok', 'If an account exists for that email, a reset link has been sent.'); res.redirect('/account/login'); });
router.get('/reset/:t', (req, res) => { const u = db.prepare('SELECT id FROM users WHERE reset_token=? AND reset_expires>?').get(req.params.t, Date.now()); if (!u) { res.flash('err', 'This reset link is invalid or has expired.'); return res.redirect('/account/forgot'); } res.page('account/reset', { t: req.params.t, seo: { noindex: true, title: 'Reset password' } }); });
router.post('/reset/:t', (req, res) => { const u = db.prepare('SELECT id FROM users WHERE reset_token=? AND reset_expires>?').get(req.params.t, Date.now()); if (!u || String(req.body.password || '').length < 8 || req.body.password !== req.body.password2) { res.flash('err', 'Passwords must match and be at least 8 characters, and the link must still be valid.'); return res.redirect('/account/reset/' + req.params.t); }
  db.prepare('UPDATE users SET password_hash=?, reset_token=NULL, reset_expires=NULL WHERE id=?').run(bcrypt.hashSync(req.body.password, 11), u.id); db.prepare("DELETE FROM sessions WHERE sess LIKE ?").run(`%"uid":${u.id}%`); res.flash('ok', 'Password updated. Please sign in.'); res.redirect('/account/login'); });
router.use(need);
const orders = u => db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(u.id);
router.get('/', (req, res) => { const os = orders(req.user); res.page('account/index', { os: os.slice(0, 3), n: os.length, wish: db.prepare('SELECT COUNT(*) n FROM wishlist WHERE user_id=?').get(req.user.id).n, seo: { title: 'My Account | VELVIQSTONE', noindex: true } }); });
router.get('/orders', (req, res) => res.page('account/orders', { os: orders(req.user).map(o => ({ ...o, items: JSON.parse(o.items) })), seo: { title: 'My Orders', noindex: true } }));
function own(req, res, next) { const o = db.prepare('SELECT * FROM orders WHERE ref=? AND user_id=?').get(req.params.ref, req.user.id); if (!o) return res.status(404).page('error', { code: 404, message: 'Order not found.', seo: { noindex: true } }); req.order = o; next(); }
router.get('/orders/:ref', own, (req, res) => { const o = req.order; const win = parseInt(S('return_window')) || 7; const canReturn = o.status === 'delivered' && o.delivered_at && (Date.now() - new Date(o.delivered_at.replace(' ', 'T') + 'Z').getTime()) < win * 864e5 && !db.prepare("SELECT 1 FROM returns WHERE order_id=? AND status!='rejected'").get(o.id);
  res.page('account/order', { o, items: JSON.parse(o.items), addr: JSON.parse(o.address), events: db.prepare('SELECT * FROM order_events WHERE order_id=? AND visible=1 ORDER BY id DESC').all(o.id), canCancel: ['pending_payment', 'pending_confirmation', 'confirmed', 'processing', 'packed'].includes(o.status), canReturn, ret: db.prepare('SELECT * FROM returns WHERE order_id=?').get(o.id), seo: { title: 'Order ' + o.ref, noindex: true } }); });
router.get('/orders/:ref/invoice', own, (req, res) => res.render('invoice', { ...res.locals, o: req.order, items: JSON.parse(req.order.items), addr: JSON.parse(req.order.address) }));
router.post('/orders/:ref/cancel', own, (req, res) => { const o = req.order; if (!['pending_payment', 'pending_confirmation', 'confirmed', 'processing', 'packed'].includes(o.status)) { res.flash('err', 'This order has been dispatched and can no longer be cancelled. You can request a return after delivery.'); return res.redirect('/account/orders/' + o.ref); }
  Shop.setStatus(o.id, 'cancelled', 'Cancelled by customer.' + (o.payment_status === 'paid' ? ' Refund to be initiated by VELVIQSTONE.' : ''), 'customer'); U.mail(S('email'), `Order cancelled ${o.ref}`, `<p>Customer cancelled order ${o.ref}.${o.payment_status === 'paid' ? ' It was PAID: please issue a refund.' : ''}</p>`); res.flash('ok', 'Your order has been cancelled.' + (o.payment_status === 'paid' ? ' Your refund will be initiated within ' + S('refund_timeline') + '.' : '')); res.redirect('/account/orders/' + o.ref); });
router.post('/orders/:ref/return', own, (req, res) => { const o = req.order; const reasons = ['Defective Product', 'Damaged Product', 'Incorrect Product Received', 'Product Not as Described', 'Missing Product', 'Other Issue']; const win = parseInt(S('return_window')) || 7;
  const inWin = o.status === 'delivered' && o.delivered_at && (Date.now() - new Date(o.delivered_at.replace(' ', 'T') + 'Z').getTime()) < win * 864e5; if (!inWin) { res.flash('err', `Return requests must be made within ${win} days of delivery. Please contact support if you need help.`); return res.redirect('/account/orders/' + o.ref); }
  if (!reasons.includes(req.body.reason) || !String(req.body.details || '').trim()) { res.flash('err', 'Please choose a reason and describe the issue.'); return res.redirect('/account/orders/' + o.ref); }
  db.prepare('INSERT INTO returns(order_id,user_id,reason,details) VALUES(?,?,?,?)').run(o.id, req.user.id, req.body.reason, String(req.body.details).slice(0, 2000)); Shop.setStatus(o.id, 'return_requested', 'Return requested: ' + req.body.reason, 'customer'); res.flash('ok', 'Your return request has been submitted. We will review it and get back to you.'); res.redirect('/account/orders/' + o.ref); });
router.get('/profile', (req, res) => res.page('account/profile', { seo: { title: 'My Profile', noindex: true } }));
router.post('/profile', (req, res) => { const b = req.body; if (b.name) db.prepare('UPDATE users SET name=?, phone=?, marketing=? WHERE id=?').run(String(b.name).slice(0, 80), String(b.phone || '').slice(0, 20), b.marketing ? 1 : 0, req.user.id); if (b.marketing) db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(req.user.email); else db.prepare('DELETE FROM subscribers WHERE email=?').run(req.user.email); res.flash('ok', 'Profile updated.'); res.redirect('/account/profile'); });
router.post('/password', (req, res) => { const b = req.body; if (!bcrypt.compareSync(b.current || '', req.user.password_hash) || String(b.password || '').length < 8 || b.password !== b.password2) { res.flash('err', 'Check your current password. New passwords must match and be at least 8 characters.'); return res.redirect('/account/profile'); } db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(b.password, 11), req.user.id); res.flash('ok', 'Password changed.'); res.redirect('/account/profile'); });
router.post('/delete', (req, res) => { if (!bcrypt.compareSync(req.body.password || '', req.user.password_hash)) { res.flash('err', 'Password is incorrect.'); return res.redirect('/account/profile'); } db.prepare('UPDATE users SET delete_requested=1 WHERE id=?').run(req.user.id); U.mail(S('email'), 'Account deletion request', `<p>${U.esc(req.user.email)} requested account deletion.</p>`); res.flash('ok', 'Your deletion request has been sent. We will process it after checking pending orders, as required by law.'); res.redirect('/account/profile'); });
router.get('/addresses', (req, res) => res.page('account/addresses', { addrs: db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC,id').all(req.user.id), seo: { title: 'Saved Addresses', noindex: true } }));
router.post('/addresses', (req, res) => { const b = req.body; if (!b.name || !b.line1 || !b.city || !U.states.includes(b.state) || !/^[1-9]\d{5}$/.test(b.pincode || '')) { res.flash('err', 'Please complete all address fields with a valid PIN code.'); return res.redirect('/account/addresses'); } const first = !db.prepare('SELECT 1 FROM addresses WHERE user_id=?').get(req.user.id);
  if (b.is_default) db.prepare('UPDATE addresses SET is_default=0 WHERE user_id=?').run(req.user.id); db.prepare('INSERT INTO addresses(user_id,label,name,phone,line1,line2,landmark,city,state,pincode,is_default) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(req.user.id, b.label || 'Home', b.name, b.phone || '', b.line1, b.line2 || '', b.landmark || '', b.city, b.state, b.pincode, b.is_default || first ? 1 : 0); res.flash('ok', 'Address saved.'); res.redirect('/account/addresses'); });
router.post('/addresses/:id/delete', (req, res) => { db.prepare('DELETE FROM addresses WHERE id=? AND user_id=?').run(req.params.id, req.user.id); res.redirect('/account/addresses'); });
router.get('/notifications', (req, res) => res.page('account/notifications', { ev: db.prepare('SELECT e.*, o.ref FROM order_events e JOIN orders o ON o.id=e.order_id WHERE o.user_id=? AND e.visible=1 ORDER BY e.id DESC LIMIT 30').all(req.user.id), seo: { title: 'Notifications', noindex: true } }));
router.get('/reviews', (req, res) => res.page('account/reviews', { rs: db.prepare('SELECT r.*, p.name pname, p.slug FROM reviews r JOIN products p ON p.id=r.product_id WHERE r.user_id=? ORDER BY r.id DESC').all(req.user.id), seo: { title: 'My Reviews', noindex: true } }));
router.get('/returns', (req, res) => res.page('account/returns', { rs: db.prepare('SELECT r.*, o.ref FROM returns r JOIN orders o ON o.id=r.order_id WHERE r.user_id=? ORDER BY r.id DESC').all(req.user.id), seo: { title: 'Returns & Refunds', noindex: true } }));
module.exports = router;
