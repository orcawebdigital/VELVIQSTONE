require('dotenv').config();
const express = require('express'), path = require('path'), fs = require('fs'), crypto = require('crypto');
const helmet = require('helmet'), compression = require('compression'), session = require('express-session'), multer = require('multer'), rateLimit = require('express-rate-limit');
const ctx = require('./lib/ctx'), Preview = require('./lib/preview');
const db = require('./lib/db'), S = require('./lib/settings'), U = require('./lib/util'), M = require('./lib/media'), Shop = require('./lib/shop');
require('../scripts/seed')();
// The hosting runtime may load the Express app through a launcher.
require('./lib/customer-mail').start();
require('./lib/store-alerts').start();
const app = express();
app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '../views')); app.set('trust proxy', 1); app.disable('x-powered-by');
const prod = process.env.NODE_ENV === 'production';
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'", 'https://checkout.razorpay.com', 'https://www.googletagmanager.com', 'https://connect.facebook.net'],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com', 'https://www.google-analytics.com', 'https://www.facebook.com'],
    mediaSrc: ["'self'", 'https://res.cloudinary.com'], frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
    connectSrc: ["'self'", 'https://lumberjack.razorpay.com', 'https://api.razorpay.com', 'https://www.google-analytics.com'], formAction: ["'self'", 'https://api.razorpay.com'], objectSrc: ["'none'"], upgradeInsecureRequests: prod ? [] : null } },
  crossOriginEmbedderPolicy: false, crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }, hsts: prod }));
app.use(compression());
app.use('/webhooks/razorpay', express.raw({ type: '*/*', limit: '1mb' }), require('./routes/webhook'));
require('./routes/nimbus-hook').mount(app,express,rateLimit);
app.use('/webhooks/shiprocket', require('./routes/shiprocket-webhook'));
app.use(express.urlencoded({ extended: true, limit: '1mb' })); app.use(express.json({ limit: '1mb' }));
app.use('/vendor/chart.js', express.static(path.join(__dirname, '../node_modules/chart.js/dist/chart.umd.js')));
const PUB = path.join(__dirname, '../public');
app.use(express.static(PUB, { maxAge: prod ? '7d' : '1h', index: false }));   // css/js urls carry ?v=<file time>, so long caching is safe
const _v = {}; const assetV = f => { const c = _v[f]; if (c && Date.now() - c.t < 10000) return c.v; let v = '1'; try { v = Math.floor(fs.statSync(path.join(PUB, f)).mtimeMs / 1000).toString(36); } catch (e) { } _v[f] = { v, t: Date.now() }; return v; };
// page-view counter: queued in memory and written in one batch (no database write during a page request)
const evq = []; const flushEvents = () => { if (!evq.length) return; const rows = evq.splice(0); try { const ins = db.raw.prepare('INSERT INTO events(type,path) VALUES(?,?)'); db.raw.transaction(rs => { for (const r of rs) ins.run('view', r); })(rows); } catch (e) { } };
setInterval(flushEvents, 4000).unref(); process.on('exit', flushEvents);
// sessions (SQLite store)
class Store extends session.Store {
  get(sid, cb) { try { const r = db.prepare('SELECT sess FROM sessions WHERE sid=? AND expires>?').get(sid, Date.now()); cb(null, r ? JSON.parse(r.sess) : null); } catch (e) { cb(e); } }
  set(sid, sess, cb) { try { const exp = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 864e5; db.prepare('INSERT INTO sessions(sid,sess,expires) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expires=excluded.expires').run(sid, JSON.stringify(sess), exp); cb && cb(); } catch (e) { cb && cb(e); } }
  destroy(sid, cb) { db.prepare('DELETE FROM sessions WHERE sid=?').run(sid); cb && cb(); }
}
const secretFile = path.join(__dirname, '../data/.session-secret');
let secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET;
if (!secret) { if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); secret = fs.readFileSync(secretFile, 'utf8'); }
app.use(session({ store: new Store(), secret, name: 'vs.sid', resave: false, saveUninitialized: false, rolling: true, cookie: { httpOnly: true, sameSite: 'lax', secure: prod, maxAge: 1000 * 60 * 60 * 24 * 30 } }));
setInterval(() => { try { db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now()); Shop.expireUnpaid(); } catch (e) { } }, 5 * 60 * 1000).unref();
// multipart (uploads) must be parsed before CSRF check
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 20 } });
app.use((req, res, next) => /^multipart\//.test(req.headers['content-type'] || '') ? upload.any()(req, res, err => { if (err) { req.uploadError = err.message; } next(); }) : next());
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = U.token(16);
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
    const t = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
    if (t !== req.session.csrf) return res.status(403).send('<!doctype html><meta name=viewport content="width=device-width"><body style="font-family:sans-serif;padding:3rem;text-align:center"><h2>Session expired</h2><p>Please go back, refresh the page and try again.</p><p><a href="/">Home</a></p>');
  }
  next();
});
// user + shared locals
app.use((req, res, next) => {
  req.user = req.session.uid ? db.prepare('SELECT * FROM users WHERE id=? AND status=?').get(req.session.uid, 'active') : null;
  if (req.session.uid && !req.user) delete req.session.uid;
  const l = res.locals; l.S = S; l.U = U; l.M = M; l.user = req.user; l.csrf = req.session.csrf; l.path = req.path; l.req = req; l.q = req.query;
  l.baseUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  l.cartCount = (req.session.cart || []).reduce((a, i) => a + (i.qty || 0), 0);
  l.wishCount = req.user ? db.prepare('SELECT COUNT(*) n FROM wishlist WHERE user_id=?').get(req.user.id).n : (req.session.wish || []).length;
  l.flash = req.session.flash; delete req.session.flash;
  l.fill = html => String(html || '').replace(/\{\{(\w+)\}\}/g, (_, k) => ({ email: S('email'), phone: S('phone'), phone_display: S('phone_display'), address: S('address'), hours: S('support_hours'), brand: S('brand_name'), window: S('return_window'), refund: S('refund_timeline'), processing: S('processing_time'), delivery: S('delivery_time'), flat: S('shipping_flat'), freemin: S('free_ship_min'), legal: S('legal_name') || S('brand_name') })[k] ?? '');
  l.socials = [['instagram', S('instagram_url')], ['facebook', S('facebook_url')], ['youtube', S('youtube_url')]];
  l.V = assetV; l.pv = false;
  if (!req.query.__pv && !/^\/(admin|api|account)/.test(req.path) && evq.length < 5000) evq.push(req.path.slice(0, 200));
  next();
});
// admin live preview (?__pv=token): render the storefront from the editor's private draft copy
app.use((req, res, next) => {
  const tok = req.query.__pv; if (!tok) return next();
  const e = Preview.get(tok);
  if (!e || !req.user || req.user.role === 'customer' || e.uid !== req.user.id) return res.redirect(req.path);
  res.set('Cache-Control', 'no-store'); res.locals.pv = true;
  ctx.run({ db: e.db, settings: e.settings }, next);
});
app.use((req, res, next) => {
  res.flash = (type, msg) => { req.session.flash = { type, msg }; };
  res.page = (view, data = {}) => app.render(view, { ...res.locals, cats: shared.cats(), navCats: shared.cats(), mega: shared.mega(), ...data }, (err, body) => {
    if (err) return next(err);
    res.render('layout', { ...data, body, seo: data.seo || {}, cats: shared.cats(), navCats: shared.cats(), mega: shared.mega() });
  });
  res.admin = (view, data = {}) => app.render('admin/' + view, { ...res.locals, ...data }, (err, body) => err ? next(err) : res.render('admin/layout', { ...data, body, adminNav: require('./routes/admin').nav, title: data.title || 'Admin' }));
  next();
});
const shared = { _c: null, _t: 0, _m: null,
  load() { return { c: db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND ${Shop.live}) n FROM categories c WHERE c.active=1 ORDER BY c.sort,c.id`).all().filter(c => c.n > 0), m: Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.is_trending=1 ORDER BY p.id DESC LIMIT 4`).all()) }; },
  cats() { if (ctx.getStore()) return this.load().c; if (!this._c || Date.now() - this._t > 30000) { const r = this.load(); this._c = r.c; this._m = r.m; this._t = Date.now(); } return this._c; },
  mega() { if (ctx.getStore()) return this.load().m; this.cats(); return this._m; } };
app.locals.shared = shared;
// maintenance mode
app.use((req, res, next) => { if (S('maintenance') === '1' && !/^\/(admin|static|brand|css|js|uploads|webhooks)/.test(req.path) && !(req.user && req.user.role !== 'customer')) return res.status(503).page('error', { code: 503, message: 'We are polishing a few things. VELVIQSTONE will be back shortly.', seo: { noindex: true } }); next(); });
const limiter = (max, windowMs = 15 * 60 * 1000) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: 'Too many attempts. Please try again later.' });
app.use(['/account/delete','/account/password','/account/login', '/account/register', '/account/forgot', '/admin/login', '/admin/setup'], limiter(30));
app.use(['/contact', '/grievance', '/newsletter', '/reviews'], limiter(40));
app.use('/', require('./routes/shop'));
require('./lib/campaigns').preferences(app);
require('./lib/campaigns').start();
app.use('/account', require('./routes/account'));
app.use('/checkout/progress',limiter(100));
app.use('/checkout', require('./routes/checkout'));
app.use('/', require('./routes/checkout').root);
app.use('/admin', require('./routes/admin').router);
app.use((req, res) => res.status(404).page('error', { code: 404, message: 'This page could not be found.', seo: { noindex: true, title: 'Page not found' } }));
app.use((err, req, res, next) => {
  console.error(err); if (res.headersSent) return next(err);
  const msg = req.uploadError || (prod ? 'Something went wrong on our side. Please try again.' : err.message);
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: msg });
  res.status(500).page('error', { code: 500, message: msg, seo: { noindex: true, title: 'Error' } });
});
const port = process.env.PORT || 3000;
if (require.main === module) app.listen(port, () => {
  console.log(`\n  VELVIQSTONE running at http://localhost:${port}`);
  if (!db.prepare("SELECT 1 FROM users WHERE role!='customer' LIMIT 1").get()) {
    let code = process.env.ADMIN_SETUP_KEY; if (!code) { code = U.token(5).toUpperCase(); }
    app.locals.setupKey = code; console.log(`  First-time admin setup: http://localhost:${port}/admin/setup\n  One-time setup code: ${code}\n`);
  }
});
module.exports = app;
