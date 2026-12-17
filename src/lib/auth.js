// Customer sign-in without a password: Google (OAuth 2.0), email OTP and email magic link.
// Only customer accounts can use these. Staff sign in through /admin/login with their password.
const crypto = require('crypto');
const db = require('./db'), S = require('./settings'), U = require('./util');
const A = {};
A.fetch = (...a) => fetch(...a);                       // replaceable in tests
const pepper = () => process.env.AUTH_SECRET || 'velviqstone-dev-secret';
const hash = v => crypto.createHmac('sha256', pepper()).update(String(v)).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const now = () => Date.now();

A.google = () => ({ id: process.env.GOOGLE_CLIENT_ID || S('google_client_id') || '', secret: process.env.GOOGLE_CLIENT_SECRET || S('google_client_secret') || '' });
A.methods = () => { const g = A.google(); return { google: S('login_google') === '1' && !!(g.id && g.secret), otp: S('login_otp') === '1', magic: S('login_magic') === '1', password: S('login_password') !== '0' }; };

// ---- limits: 5 emails per address and 15 per IP per hour
A.allowed = (email, ip) => {
  const since = new Date(now() - 3600e3).toISOString().slice(0, 19).replace('T', ' ');
  const e = db.prepare("SELECT COUNT(*) n FROM login_tokens WHERE email=? AND created_at>=?").get(email, since).n;
  const i = db.prepare("SELECT COUNT(*) n FROM login_tokens WHERE ip=? AND created_at>=?").get(ip || '', since).n;
  return e < 5 && i < 15;
};
// ---- issue a 6-digit code ('otp') or a long link token ('magic'); only a hash is stored
A.issue = (kind, email, ip) => {
  email = String(email).trim().toLowerCase();
  const value = kind === 'otp' ? String(crypto.randomInt(0, 1000000)).padStart(6, '0') : crypto.randomBytes(32).toString('hex');
  const mins = kind === 'otp' ? Math.min(30, Math.max(3, parseInt(S('otp_minutes')) || 10)) : 15;
  db.prepare('UPDATE login_tokens SET used=1 WHERE email=? AND kind=? AND used=0').run(email, kind);
  db.prepare('INSERT INTO login_tokens(kind,email,hash,expires_at,ip) VALUES(?,?,?,?,?)').run(kind, email, kind === 'otp' ? hash(email + '|' + value) : hash(value), now() + mins * 60e3, ip || '');
  if (!U.smtpOn() && process.env.NODE_ENV !== 'production') console.log(`[dev] ${kind === 'otp' ? 'sign-in code' : 'sign-in link token'} for ${email}: ${value}`);
  return { value, mins };
};
A.verifyOtp = (email, code) => {
  email = String(email).trim().toLowerCase(); code = String(code || '').replace(/\D/g, '');
  const row = db.prepare("SELECT * FROM login_tokens WHERE email=? AND kind='otp' AND used=0 ORDER BY id DESC LIMIT 1").get(email);
  if (!row || row.expires_at < now() || code.length !== 6) return false;
  if (row.attempts >= 5) { db.prepare('UPDATE login_tokens SET used=1 WHERE id=?').run(row.id); return false; }
  if (!safeEq(row.hash, hash(email + '|' + code))) { db.prepare('UPDATE login_tokens SET attempts=attempts+1 WHERE id=?').run(row.id); return false; }
  db.prepare('UPDATE login_tokens SET used=1 WHERE id=?').run(row.id); return true;
};
A.peekMagic = token => { const row = db.prepare("SELECT * FROM login_tokens WHERE kind='magic' AND hash=? AND used=0").get(hash(String(token || ''))); return row && row.expires_at >= now() ? row : null; };
A.consumeMagic = token => { const row = A.peekMagic(token); if (!row) return null; db.prepare('UPDATE login_tokens SET used=1 WHERE id=?').run(row.id); return row.email; };

// ---- find or create the customer for a verified email
A.userFor = (email, { name, googleId, avatar } = {}) => {
  email = String(email).trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: 'Please enter a valid email address.' };
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (u) {
    if (u.role !== 'customer') return { error: 'This email belongs to a staff account. Please sign in at the admin login.' };
    if (u.status !== 'active') return { error: 'This account is not active. Please contact support.' };
    db.prepare('UPDATE users SET verified=1, verify_token=NULL, google_id=COALESCE(google_id,?), avatar=COALESCE(?,avatar), name=COALESCE(NULLIF(name,\'\'),?) WHERE id=?').run(googleId || null, avatar || null, name || null, u.id);
    return { user: db.prepare('SELECT * FROM users WHERE id=?').get(u.id), created: false };
  }
  if (S('registration_open') !== '1') return { error: 'New account sign-ups are closed right now.' };
  const nm = String(name || email.split('@')[0].replace(/[._-]+/g, ' ')).trim().replace(/\b\w/g, c => c.toUpperCase()).slice(0, 80);
  const id = db.prepare('INSERT INTO users(name,email,verified,google_id,avatar) VALUES(?,?,1,?,?)').run(nm, email, googleId || null, avatar || null).lastInsertRowid;
  return { user: db.prepare('SELECT * FROM users WHERE id=?').get(id), created: true };
};

// ---- Google OAuth 2.0 (authorization-code flow, server side)
A.googleUrl = redirectUri => {
  const g = A.google(), state = crypto.randomBytes(16).toString('hex'), nonce = crypto.randomBytes(16).toString('hex');
  const q = new URLSearchParams({ client_id: g.id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account', access_type: 'online' });
  return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, state, nonce };
};
A.googleExchange = async (code, redirectUri, nonce) => {
  const g = A.google();
  const r = await A.fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: g.id, client_secret: g.secret, redirect_uri: redirectUri, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(12000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id_token) throw new Error(j.error_description || 'Google did not accept the sign-in. Please try again.');
  // the id_token comes straight from Google over TLS, so we validate its claims (signature check is not required for this direct exchange)
  const c = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url').toString('utf8'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss)) throw new Error('Unexpected Google issuer.');
  if (c.aud !== g.id) throw new Error('This Google token was not issued for our site.');
  if (!c.exp || c.exp * 1000 < now()) throw new Error('The Google sign-in expired. Please try again.');
  if (nonce && c.nonce !== nonce) throw new Error('Sign-in could not be verified. Please try again.');
  if (!c.email || c.email_verified !== true) throw new Error('Your Google email is not verified.');
  return { email: c.email.toLowerCase(), name: c.name || '', sub: c.sub, picture: c.picture || '' };
};
A.safeEq = safeEq;
module.exports = A;
