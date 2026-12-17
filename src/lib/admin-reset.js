'use strict';
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('./db').raw;
const U = require('./util');
const enabled = () => /^(true|1|on)$/i.test((process.env.ADMIN_RESET_ENABLED || '').trim());
const minutes = () => {
  const n = Number(process.env.ADMIN_RESET_MINUTES);
  return Number.isInteger(n) && n >= 5 && n <= 30 ? n : 10;
};
const destination = () => (process.env.ADMIN_RESET_EMAIL || '').trim().toLowerCase();
const allowed = email => !!destination() && destination() === email.toLowerCase();
function mask(email) {
  const [name,domain]=email.split('@');
  const letters=Array.from(name);
  const visible=letters.length>=6 ? 3 : letters.length>=3 ? 1 : 0;
  return letters.slice(0,visible).join('')+'**'+(letters.length>=4 ? letters.at(-1) : '')+'@'+domain;
}
const secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET || crypto.randomBytes(32);
const mac = (...fields) => crypto.createHmac('sha256', secret).update(JSON.stringify(fields)).digest('hex');
db.exec(`CREATE TABLE IF NOT EXISTS admin_recovery(
  challenge TEXT PRIMARY KEY, uid INTEGER NOT NULL, digest TEXT NOT NULL,
  issued INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS admin_recovery_time ON admin_recovery(issued);`);
function replacePassword(user, hash, detail) {
  db.prepare('UPDATE users SET password_hash=?, reset_token=NULL, reset_expires=NULL WHERE id=?').run(hash,user.id);
  db.prepare('DELETE FROM admin_recovery WHERE uid=?').run(user.id);
  db.prepare("DELETE FROM sessions WHERE json_valid(sess) AND json_extract(sess,'$.uid')=?").run(user.id);
  U.log({user},'admin.password_reset',detail);
}

// A deployment is a one-time instruction, never a second way to log in.
function applyHostReset() {
  const password = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_PASSWORD;
  if (!password) return;
  const email = (process.env.ADMIN_RESET_EMAIL || '').trim().toLowerCase();
  const warn = reason => console.warn('[admin reset] '+reason);
  if (!/^[^\s,;<>@" ]+@[^\s,;<>@" ]+\.[^\s,;<>@" ]+$/.test(email))
    return warn('Set ADMIN_RESET_EMAIL to one registered super admin email.');
  if (password.trim().length < 12 || Buffer.byteLength(password)>72 ||
      [process.env.AUTH_SECRET,process.env.ADMIN_SETUP_KEY,process.env.SMTP_PASSWORD].includes(password))
    return warn('Choose a separate password of at least 12 characters and at most 72 bytes.');
  // Keep a salted, one-way receipt for each hosting value, independent of AUTH_SECRET.
  // Never replay an old hosting value after an email reset, even on rollback.
  db.exec(`CREATE TABLE IF NOT EXISTS admin_host_salts(
      uid INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, salt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_host_receipts(
      uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL,
      PRIMARY KEY(uid,fingerprint));`);
  const user = db.prepare("SELECT id,email,password_hash FROM users WHERE email=? AND role='super_admin' AND status='active'").get(email);
  if (!user) return warn('No matching active super admin. Nothing changed.');
  db.prepare('INSERT OR IGNORE INTO admin_host_salts(uid,salt) VALUES(?,?)').run(user.id,crypto.randomBytes(32).toString('hex'));
  const salt=db.prepare('SELECT salt FROM admin_host_salts WHERE uid=?').get(user.id).salt;
  const fingerprint=crypto.scryptSync(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('hex');
  if (db.prepare('SELECT 1 FROM admin_host_receipts WHERE uid=? AND fingerprint=?').get(user.id,fingerprint))
    return warn('Already processed. Password unchanged.');
  // If upgrading the counter-based patch, never treat a value with a used ID as a fresh reset.
  const legacy = process.env.ADMIN_RESET_ID &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='admin_host_resets'").get() &&
    db.prepare('SELECT 1 FROM admin_host_resets WHERE uid=? AND last_id>=?').get(user.id, Number(process.env.ADMIN_RESET_ID)||0);
  const skip=legacy || bcrypt.compareSync(password,user.password_hash || '');
  const hash=skip ? null : bcrypt.hashSync(password,12);
  const applied = db.transaction(()=>{
    const change=db.prepare(`INSERT OR IGNORE INTO admin_host_receipts(uid,fingerprint)
      SELECT id,? FROM users WHERE id=? AND email=? AND role='super_admin' AND status='active' AND password_hash=?`)
      .run(fingerprint,user.id,email,user.password_hash);
    if (!change.changes || skip) return false;
    replacePassword(user,hash,'Hosting reset completed');
    return true;
  })();
  if (!applied) return warn('Password unchanged. Remove ADMIN_RESET_ID and use a fresh ADMIN_PASSWORD for a new reset.');
  console.info('[admin reset] Password updated. Remove ADMIN_PASSWORD from hosting settings.');
  if (U.smtpOn()) void U.mail(user.email,'VELVIQSTONE admin password changed',
    '<p>Your administrator password was changed through hosting settings. If this was unexpected, secure your hosting account and contact the store owner immediately.</p>');
}
try { applyHostReset(); } catch { console.error('[admin reset] Hosting reset failed. Check database access and try again.'); }


const digest = (user, challenge, sid, code) =>
  mac('admin-recovery', user.id, user.email, user.role, user.password_hash, challenge, sid, code);

const issue = db.transaction((email, challenge, sid) => {
  const now = Date.now();
  db.prepare('DELETE FROM admin_recovery WHERE issued < ?').run(now - 1800000);
  const u = db.prepare("SELECT * FROM users WHERE email=? AND status='active' AND role='super_admin'").get(email);
  if (!u || !allowed(u.email) || !/^[^\s<>,;@"]+@[^\s<>,;@"]+\.[^\s<>,;@"]+$/.test(u.email)) return;
  const recent = db.prepare('SELECT COUNT(*) n, MAX(issued) last FROM admin_recovery WHERE uid=? AND issued>?').get(u.id, now-900000);
  if (recent.n >= 3 || recent.last > now-60000) return {limited:true};
  const code = String(crypto.randomInt(100000000)).padStart(8,'0');
  db.prepare('INSERT INTO admin_recovery(challenge,uid,digest,issued,expires) VALUES(?,?,?,?,?)')
    .run(challenge, u.id, digest(u, challenge, sid, code), now, now + minutes()*60000);
  return { email:u.email, code };
});

const verify = db.transaction((challenge, sid, code, newHash) => {
  const row = db.prepare(`SELECT u.*, r.digest FROM admin_recovery r JOIN users u ON u.id=r.uid
    WHERE r.challenge=? AND r.expires>? AND r.attempts<5 AND u.status='active' AND u.role='super_admin'`).get(challenge, Date.now());
  if (!row || !enabled() || !allowed(row.email)) return false;
  if (!crypto.timingSafeEqual(Buffer.from(row.digest),Buffer.from(digest(row,challenge,sid,code)))) {
    db.prepare('UPDATE admin_recovery SET attempts=attempts+1 WHERE challenge=?').run(challenge);
    return false;
  }
  if (!newHash) return true;
  replacePassword(row,newHash,'Email verification completed');
  return row.email;
});

module.exports = function mount(router) {
  const limit = require('express-rate-limit');
  const throttle = max => limit({windowMs:900000, max, standardHeaders:true, legacyHeaders:false,
    skip:req=>req.method!=='POST',message:'Too many attempts. Please try again in 15 minutes.'});
  router.use(['/login','/forgot','/reset'],(req,res,next)=>{
    res.set('Cache-Control','no-store');
    res.locals.adminResetEnabled = enabled();
    next();
  });
  router.use(['/forgot','/reset'],(req,res,next)=>{
    if (!enabled() || req.query.__pv) return res.redirect('/admin/login');
    if (req.user) return res.redirect(req.user.role==='customer'?'/account':'/admin');
    res.locals.minutes = minutes();
    res.locals.maskedEmail = req.session.adminMaskedEmail || '';
    res.locals.deliveryAvailable = true;
    next();
  });
  router.get('/forgot',(req,res)=>res.render('admin/auth',{mode:'forgot'}));
  router.post('/forgot',throttle(8),async(req,res,next)=>{
    try {
      const unavailable = () => res.status(503).render('admin/auth',{mode:'forgot',deliveryAvailable:false,error:'Password recovery is unavailable. Contact the store owner.'});
      if (!U.smtpOn() || !destination()) return unavailable();
      const challenge = crypto.randomBytes(32).toString('hex');
      // Never use a recipient supplied by the browser.
      const mail = issue(destination(),challenge,req.sessionID);
      if (!mail) return unavailable();
      if (mail.limited) {
        const prior=req.session.adminRecovery?.length && req.session.adminMaskedEmail;
        return res.status(429).render('admin/auth',{mode:prior?'reset':'forgot',
          error:'Please wait before requesting another code. Up to 3 emails are allowed per 15 minutes.'});
      }
      let sent=false;
      try {
        sent=await U.mail(mail.email,'VELVIQSTONE admin password reset',
          '<h2>Reset your admin password</h2><p>Enter this code in the same browser where you requested it.</p><h1>'+mail.code+'</h1><p>It expires in '+minutes()+' minutes. Never share your code. If you did not request this, ignore this email.</p>');
      } finally {
        if (!sent) db.prepare('DELETE FROM admin_recovery WHERE challenge=?').run(challenge);
      }
      if (!sent) return unavailable();
      req.session.adminMaskedEmail=mask(mail.email);
      req.session.adminRecovery=[...(req.session.adminRecovery||[]).slice(-2),challenge];
      return res.redirect('/admin/reset');
    } catch(err) { next(err); }
  });
  router.get('/reset',(req,res)=>req.session.adminRecovery?.length && req.session.adminMaskedEmail ? res.render('admin/auth',{mode:'reset'}) : res.redirect('/admin/forgot'));
  router.post('/reset',throttle(15),async(req,res,next)=>{
    try {
      if (!req.session.adminMaskedEmail) return res.redirect('/admin/forgot');
      const {password,password2} = req.body;
      const code = String(req.body.code || '').trim();
      const fail = error=>res.status(400).render('admin/auth',{mode:'reset',error});
      if (typeof password!=='string' || password.length<12 || Buffer.byteLength(password)>72 || password!==password2)
        return fail('Use matching passwords with at least 12 characters and at most 72 bytes.');
      const sid=req.sessionID;
      const invalid='Incorrect or expired code. After five incorrect attempts, request a new code.';
      const challenge = /^\d{8}$/.test(code) && (req.session.adminRecovery || []).slice().reverse().find(id=>verify(id,sid,code));
      if (!challenge) return fail(invalid);
      const hash = await bcrypt.hash(password,12);
      const email = verify(challenge,sid,code,hash);
      if (!email) return fail(invalid);
      void U.mail(email,'VELVIQSTONE admin password changed','<p>Your admin password has been changed. If this was not you, contact the store owner immediately.</p>');
      req.session.regenerate(err=>{
        if (err) return next(err);
        res.flash('ok','Password changed. Sign in with your new password.');
        res.redirect('/admin/login');
      });
    } catch (err) { next(err); }
  });
};
