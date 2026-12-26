const express = require('express'), router = express.Router(), bcrypt = require('bcryptjs');
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), Shop = require('../lib/shop'), Auth = require('../lib/auth');
const need = (req, res, next) => { if (!req.user) { req.session.next = req.originalUrl; return res.redirect('/account/login'); } if (req.user.role !== 'customer' && false) return next(); next(); };
function loginUser(req, res, u, created=false) {
  const activity=require('../lib/cart-activity'),visitor=activity.visitor(req);
  const guest = req.session.cart || [], wish = req.session.wish || [], orders = req.session.orders;
  let saved = []; try { saved = JSON.parse(u.cart_json || '[]'); } catch (e) { }
  const merged = [...saved]; for (const g of guest) { const ex = merged.find(i => i.pid === g.pid && (i.vid || null) === (g.vid || null)); if (ex) ex.qty = Math.min(10, ex.qty + g.qty); else merged.push(g); }
  return new Promise(ok => req.session.regenerate(() => { req.session.uid = u.id; req.session.cart = merged; req.session.orders = orders; req.session.csrf = U.token(16); wish.forEach(w => db.prepare('INSERT OR IGNORE INTO wishlist VALUES(?,?)').run(u.id, w));
    db.prepare("UPDATE users SET last_login=datetime('now'), cart_json=? WHERE id=?").run(JSON.stringify(merged), u.id);
    activity.link(visitor,u.id);
    require('../lib/customer-mail').login(u.id,created); ok(); }));
}
router.get('/login', (req, res) => res.page('account/login', { auth: Auth.methods(), seo: { title: 'Sign in | VELVIQSTONE', noindex: true } }));
router.post('/login', async (req, res) => {
  if (!Auth.methods().password) { res.flash('err', 'Password sign-in is turned off. Please use another sign-in option.'); return res.redirect('/account/login'); }
  const u = db.prepare("SELECT * FROM users WHERE email=? AND role='customer'").get(String(req.body.email || '').trim());
  if (!u || u.status !== 'active' || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash || '')) { res.flash('err', 'Incorrect email or password.'); return res.redirect('/account/login'); }
  const next = req.session.next; await loginUser(req, res, u); res.redirect(next && next.startsWith('/') ? next : '/account');
});

// Google sign-in
const done = async (req, res, r) => { if (r.error) { res.flash('err', r.error); return res.redirect('/account/login'); } const next = req.session.next; await loginUser(req, res, r.user,r.created); res.flash('ok', r.created ? 'Welcome to VELVIQSTONE! Your account is ready.' : 'Signed in. Welcome back!'); res.redirect(next && next.startsWith('/') ? next : '/account'); };
const gRedirect = res => `${res.locals.baseUrl}/account/google/callback`;
router.get('/google', (req, res) => {
  if (!Auth.methods().google) { res.flash('err', 'Google sign-in is not available right now.'); return res.redirect('/account/login'); }
  delete req.session.deleteChallenge;
  const g = Auth.googleUrl(gRedirect(res)); req.session.gstate = g.state; req.session.gnonce = g.nonce; res.redirect(g.url);
});
router.get('/google/callback', async (req, res) => {
  // A deletion challenge must never create an account or switch the signed-in user.
  const challenge=req.session.deleteChallenge;
  if(challenge){
    delete req.session.deleteChallenge;
    delete req.session.deleteProof;
    const {code,state,error}=req.query;
    if(!req.user||req.user.role!=='customer'||req.user.id!==challenge.uid||
        challenge.until<Date.now()||error||typeof code!=='string'||typeof state!=='string'||!Auth.safeEq(challenge.state,state))
      return deletionError(res,'Verification cancelled or expired. Your account is unchanged.');
    try{
      const identity=await Auth.googleExchange(code,gRedirect(res),challenge.nonce);
      if(!identity.sub||identity.sub!==req.user.google_id||identity.email!==req.user.email.toLowerCase())
        return deletionError(res,'Choose the same Google account that you used to sign in.');
      req.session.deleteProof={uid:req.user.id,sub:identity.sub,until:Date.now()+5*60*1000};
      return res.redirect('/account/profile#delete-account');
    }catch{
      return deletionError(res,'Google verification failed. Please try again.');
    }
  }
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
  // No signup challenge. A supplied email is not proof of mailbox ownership.
  const id = db.prepare('INSERT INTO users(name,email,phone,password_hash,verified,marketing) VALUES(?,?,?,?,0,?)')
    .run(b.name.trim().slice(0,80),email,String(b.phone || '').slice(0,20),bcrypt.hashSync(b.password,11),b.marketing ? 1 : 0).lastInsertRowid;
  if (b.marketing) db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(email);
  await loginUser(req,res,db.prepare('SELECT * FROM users WHERE id=?').get(id),true);
  res.flash('ok','Welcome to VELVIQSTONE! Your account is ready.');
  res.redirect('/account');
});
router.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));
router.get('/forgot', (req, res) => res.page('account/forgot', { seo: { title: 'Forgot password | VELVIQSTONE', noindex: true } }));
router.post('/forgot', (req, res) => { const u = db.prepare("SELECT * FROM users WHERE email=? AND role='customer'").get(String(req.body.email || '').trim());
  if (u) { const t = U.token(20); db.prepare('UPDATE users SET reset_token=?, reset_expires=? WHERE id=?').run(t, Date.now() + 3600e3, u.id); const link = `${res.locals.baseUrl}/account/reset/${t}`; if (!U.mail(u.email, 'Reset your VELVIQSTONE password', `<p><a href="${link}">Reset your password</a> (valid for 1 hour).</p>`) || !U.smtpOn()) console.log('[password reset link]', link); }
  res.flash('ok', 'If an account exists for that email, a reset link has been sent.'); res.redirect('/account/login'); });
router.get('/reset/:t', (req, res) => { const u = db.prepare('SELECT id FROM users WHERE role=\'customer\' AND status=\'active\' AND reset_token=? AND reset_expires>?').get(req.params.t, Date.now()); if (!u) { res.flash('err', 'This reset link is invalid or has expired.'); return res.redirect('/account/forgot'); } res.page('account/reset', { t: req.params.t, seo: { noindex: true, title: 'Reset password' } }); });
router.post('/reset/:t', (req, res) => { const u = db.prepare('SELECT id FROM users WHERE role=\'customer\' AND status=\'active\' AND reset_token=? AND reset_expires>?').get(req.params.t, Date.now()); if (!u || String(req.body.password || '').length < 8 || req.body.password !== req.body.password2) { res.flash('err', 'Passwords must match and be at least 8 characters, and the link must still be valid.'); return res.redirect('/account/reset/' + req.params.t); }
  db.prepare('UPDATE users SET password_hash=?, verified=1, verify_token=NULL, reset_token=NULL, reset_expires=NULL WHERE id=?').run(bcrypt.hashSync(req.body.password, 11), u.id); db.prepare("DELETE FROM sessions WHERE json_valid(sess) AND json_extract(sess,'$.uid')=?").run(u.id); res.flash('ok', 'Password updated. Please sign in.'); res.redirect('/account/login'); });
function deletionError(res,msg){
  res.flash('err',msg);
  return res.redirect('/account/profile');
}
function googleVerified(req){
  const proof=req.session.deleteProof;
  return !!(proof&&req.user.google_id&&proof.uid===req.user.id&&proof.sub===req.user.google_id&&proof.until>Date.now());
}
function correctPassword(u,value){
  return typeof value==='string' && value.length>0 && typeof u.password_hash==='string' &&
    u.password_hash.length>0 && bcrypt.compareSync(value,u.password_hash);
}
router.use(need);
router.post('/delete/google',(req,res)=>{
  if(req.user.role!=='customer')return res.sendStatus(403);
  if(req.user.delete_requested)return res.redirect('/account/profile#delete-account');
  if(!req.user.google_id||!Auth.methods().google)
    return deletionError(res,'Google sign-in is unavailable. Use Forgot password to set a store password.');
  const g=Auth.googleUrl(gRedirect(res));
  delete req.session.gstate;delete req.session.gnonce;delete req.session.deleteProof;
  req.session.deleteChallenge={uid:req.user.id,state:g.state,nonce:g.nonce,until:Date.now()+5*60*1000};
  // Finish the same-origin POST before the top-level OAuth navigation.
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).send(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify your account | VELVIQSTONE</title>
<style>body{font:16px/1.6 system-ui;color:#11194a;background:#faf8f5;margin:0}main{margin:12vh auto;padding:2rem;max-width:30rem;background:white;border:1px solid #e9e1d5;border-radius:16px}a{color:inherit}#google{display:inline-block;padding:12px 22px;background:#101956;color:white;text-decoration:none;border-radius:8px}</style>
<main><strong>VELVIQSTONE</strong><h1>Opening Google…</h1>
<p>Choose the Google account you used to sign in. You will return here to confirm your request.</p>
<a id="google" href="${U.esc(g.url)}">Continue with Google</a>
<p><a href="/account/profile#delete-account">Cancel and return to profile</a></p></main>
<script>window.location.replace(document.getElementById('google').href)</script></html>`);
});
router.get('/coupons',(req,res)=>{
  const requests=db.prepare('SELECT state,note,created_at FROM coupon_requests WHERE user_id=? ORDER BY id DESC LIMIT 10').all(req.user.id);
  const cart=req.session.cart||[];
  const t=Shop.totals(cart,req.session.coupon,req.user,req.user.email);
  const offers=Shop.wallet(null,req.user).map(o=>({...o,reason:!t.lines.length?'Add items to your bag':Shop.couponCheck(o.code,t.lines,req.user,req.user.email).error}));
  res.set('Cache-Control','private, no-store').page('account/coupons',{offers,requests,applied:t.coupon?.code,seo:{title:'My Coupons',noindex:true}});
});
router.post('/coupons/apply',(req,res)=>{
  const result=Shop.couponCheck(req.body.code,Shop.cartLines(req.session.cart||[]),req.user,req.user.email);
  if(result.error){res.flash('err',result.error);return res.redirect('/account/coupons');}
  req.session.coupon=result.coupon.code;
  require('../lib/cart-activity').record(req,'coupon',result.coupon.code);
  res.redirect('/cart');
});
router.post('/coupons/request',(req,res)=>{
  if(req.user.role!=='customer')return res.sendStatus(403);
  const note=String(req.body.note||'').trim().slice(0,250);
  const result=db.prepare('INSERT OR IGNORE INTO coupon_requests(user_id,note) VALUES(?,?)').run(req.user.id,note);
  res.flash('ok',result.changes?'Request sent. Check back here for a reply.':'Your request is already pending.');
  res.redirect('/account/coupons');
});
const orders = u => db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(u.id);
router.get('/', (req, res) => { const os = orders(req.user); res.page('account/index', { os: os.slice(0, 3), n: os.length, wish: db.prepare('SELECT COUNT(*) n FROM wishlist WHERE user_id=?').get(req.user.id).n, seo: { title: 'My Account | VELVIQSTONE', noindex: true } }); });
router.get('/orders', (req, res) => res.page('account/orders', { os: orders(req.user).map(o => ({ ...o, items: JSON.parse(o.items) })), seo: { title: 'My Orders', noindex: true } }));
function own(req, res, next) { const o = db.prepare('SELECT * FROM orders WHERE ref=? AND user_id=?').get(req.params.ref, req.user.id); if (!o) return res.status(404).page('error', { code: 404, message: 'Order not found.', seo: { noindex: true } }); req.order = o; next(); }
router.get('/orders/:ref', own, (req, res) => { const o = req.order; const win = parseInt(S('return_window')) || 7; const canReturn = o.status === 'delivered' && o.delivered_at && (Date.now() - new Date(o.delivered_at.replace(' ', 'T') + 'Z').getTime()) < win * 864e5 && !db.prepare("SELECT 1 FROM returns WHERE order_id=? AND status!='rejected'").get(o.id);
  res.page('account/order', { o, items: JSON.parse(o.items), addr: JSON.parse(o.address), events: db.prepare('SELECT * FROM order_events WHERE order_id=? AND visible=1 ORDER BY id DESC').all(o.id), canCancel: !o.np_booking && ['pending_payment', 'pending_confirmation', 'confirmed', 'processing', 'packed'].includes(o.status), canReturn, ret: db.prepare('SELECT * FROM returns WHERE order_id=?').get(o.id), seo: { title: 'Order ' + o.ref, noindex: true } }); });
router.get('/orders/:ref/invoice', own, (req, res) => res.set('Cache-Control','private, no-store').render('invoice', { ...res.locals, packing: false, autoPdf:true, o: req.order, items: JSON.parse(req.order.items), addr: JSON.parse(req.order.address) }));
router.post('/orders/:ref/cancel', own, (req, res) => { const o = req.order; if (o.np_booking || !['pending_payment', 'pending_confirmation', 'confirmed', 'processing', 'packed'].includes(o.status)) { res.flash('err', 'This order has been dispatched and can no longer be cancelled. You can request a return after delivery.'); return res.redirect('/account/orders/' + o.ref); }
  Shop.setStatus(o.id, 'cancelled', 'Cancelled by customer.' + (o.payment_status === 'paid' ? ' Refund to be initiated by VELVIQSTONE.' : ''), 'customer'); U.mail(S('email'), `Order cancelled ${o.ref}`, `<p>Customer cancelled order ${o.ref}.${o.payment_status === 'paid' ? ' It was PAID: please issue a refund.' : ''}</p>`); res.flash('ok', 'Your order has been cancelled.' + (o.payment_status === 'paid' ? ' Your refund will be initiated within ' + S('refund_timeline') + '.' : '')); res.redirect('/account/orders/' + o.ref); });
router.post('/orders/:ref/return', own, (req, res) => { const o = req.order; const reasons = ['Defective Product', 'Damaged Product', 'Incorrect Product Received', 'Product Not as Described', 'Missing Product', 'Other Issue']; const win = parseInt(S('return_window')) || 7;
  const inWin = o.status === 'delivered' && o.delivered_at && (Date.now() - new Date(o.delivered_at.replace(' ', 'T') + 'Z').getTime()) < win * 864e5; if (!inWin) { res.flash('err', `Return requests must be made within ${win} days of delivery. Please contact support if you need help.`); return res.redirect('/account/orders/' + o.ref); }
  if (!reasons.includes(req.body.reason) || !String(req.body.details || '').trim()) { res.flash('err', 'Please choose a reason and describe the issue.'); return res.redirect('/account/orders/' + o.ref); }
  db.prepare('INSERT INTO returns(order_id,user_id,reason,details) VALUES(?,?,?,?)').run(o.id, req.user.id, req.body.reason, String(req.body.details).slice(0, 2000)); Shop.setStatus(o.id, 'return_requested', 'Return requested: ' + req.body.reason, 'customer'); res.flash('ok', 'Your return request has been submitted. We will review it and get back to you.'); res.redirect('/account/orders/' + o.ref); });
router.get('/profile', (req, res) => res.set('Cache-Control','private, no-store').page('account/profile', { googleVerified:googleVerified(req),googleEnabled:Auth.methods().google,addrs:db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC,id DESC').all(req.user.id),latest:db.prepare('SELECT name,phone,alt_phone,address,ref FROM orders WHERE user_id=? AND address IS NOT NULL ORDER BY id DESC LIMIT 1').get(req.user.id),seo: { title: 'My Profile', noindex: true } }));
router.post('/profile', (req, res) => { const b = req.body; if (b.name) db.prepare('UPDATE users SET name=?, phone=?, marketing=? WHERE id=?').run(String(b.name).slice(0, 80), String(b.phone || '').slice(0, 20), b.marketing ? 1 : 0, req.user.id); if (b.marketing) db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(req.user.email); else db.prepare('DELETE FROM subscribers WHERE email=?').run(req.user.email); res.flash('ok', 'Profile updated.'); res.redirect('/account/profile'); });
router.post('/password', (req, res) => { const b = req.body; if (!correctPassword(req.user,b.current) || String(b.password || '').length < 8 || b.password !== b.password2) { res.flash('err', 'Check your current password. New passwords must match and be at least 8 characters.'); return res.redirect('/account/profile'); } db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(b.password, 11), req.user.id); res.flash('ok', 'Password changed.'); res.redirect('/account/profile'); });
router.post('/delete',(req,res)=>{
  const u=req.user;
  if(u.role!=='customer')return res.sendStatus(403);
  if(u.delete_requested)return res.redirect('/account/profile#delete-account');
  const verified=req.body.method==='google'?googleVerified(req):correctPassword(u,req.body.password);
  delete req.session.deleteProof;
  if(!verified)return deletionError(res,u.password_hash?'Confirm your current store password.':'Verify your Google account before requesting deletion.');
  if(req.body.confirm!=='yes')return deletionError(res,'Please confirm your deletion request.');
  const saved=db.prepare("UPDATE users SET delete_requested=1 WHERE id=? AND role='customer' AND coalesce(delete_requested,0)=0").run(u.id);
  if(saved.changes)void U.mail(S('email'),'Account deletion request','<p>Customer #'+u.id+' ('+U.esc(u.email)+') requested account deletion. Review the request in Customers.</p>');
  res.flash('ok','Your request is pending admin review. Your account has not been deleted.');
  return res.redirect('/account/profile#delete-account');
});
router.get('/addresses', (req, res) => res.page('account/addresses', { addrs: db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC,id').all(req.user.id), seo: { title: 'Saved Addresses', noindex: true } }));
router.post('/addresses', (req, res) => { const b = req.body; if (!b.name || !b.line1 || !b.city || !U.states.includes(b.state) || !/^[1-9]\d{5}$/.test(b.pincode || '')) { res.flash('err', 'Please complete all address fields with a valid PIN code.'); return res.redirect('/account/addresses'); } const first = !db.prepare('SELECT 1 FROM addresses WHERE user_id=?').get(req.user.id);
  if (b.is_default) db.prepare('UPDATE addresses SET is_default=0 WHERE user_id=?').run(req.user.id); db.prepare('INSERT INTO addresses(user_id,label,name,phone,line1,line2,landmark,city,state,pincode,is_default) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(req.user.id, b.label || 'Home', b.name, b.phone || '', b.line1, b.line2 || '', b.landmark || '', b.city, b.state, b.pincode, b.is_default || first ? 1 : 0); res.flash('ok', 'Address saved.'); res.redirect('/account/addresses'); });
router.post('/addresses/:id/delete', (req, res) => { db.prepare('DELETE FROM addresses WHERE id=? AND user_id=?').run(req.params.id, req.user.id); res.redirect('/account/addresses'); });
router.get('/notifications', (req, res) => res.page('account/notifications', { ev: db.prepare('SELECT e.*, o.ref FROM order_events e JOIN orders o ON o.id=e.order_id WHERE o.user_id=? AND e.visible=1 ORDER BY e.id DESC LIMIT 30').all(req.user.id), seo: { title: 'Notifications', noindex: true } }));
router.get('/reviews', (req, res) => res.page('account/reviews', { rs: db.prepare('SELECT r.*, p.name pname, p.slug FROM reviews r JOIN products p ON p.id=r.product_id WHERE r.user_id=? ORDER BY r.id DESC').all(req.user.id), seo: { title: 'My Reviews', noindex: true } }));
router.get('/returns', (req, res) => res.page('account/returns', { rs: db.prepare('SELECT r.*, o.ref FROM returns r JOIN orders o ON o.id=r.order_id WHERE r.user_id=? ORDER BY r.id DESC').all(req.user.id), seo: { title: 'Returns & Refunds', noindex: true } }));
module.exports = router;
