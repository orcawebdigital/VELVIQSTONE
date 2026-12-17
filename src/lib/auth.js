// Google sign-in for customers. Staff use /admin/login.
const crypto = require('crypto');
const db = require('./db'), S = require('./settings');
const A = {};
A.fetch = (...a) => fetch(...a);                       // replaceable in tests
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const now = () => Date.now();

A.google = () => ({ id: process.env.GOOGLE_CLIENT_ID || S('google_client_id') || '', secret: process.env.GOOGLE_CLIENT_SECRET || S('google_client_secret') || '' });
A.methods = () => {
  const g = A.google();
  return { google: S('login_google') === '1' && !!(g.id && g.secret), password:true };
};

// ---- find or create the customer for a verified email
A.userFor = (email, { name, googleId, avatar } = {}) => {
  email = String(email).trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: 'Please enter a valid email address.' };
  if (!googleId) return { error: 'Google sign-in could not be confirmed.' };
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (u) {
    if (u.role !== 'customer') return { error: 'This email belongs to a staff account. Please sign in at the admin login.' };
    if (u.status !== 'active') return { error: 'This account is not active. Please contact support.' };
    if (u.google_id && u.google_id !== googleId) return { error: 'Use the original Google account for this email.' };
    // Avoid linking a Google identity to a password set by someone else.
    if (!u.google_id && !u.verified && u.password_hash)
      return { error: 'This email already has a password account. Sign in with your password or choose Forgot password?' };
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
