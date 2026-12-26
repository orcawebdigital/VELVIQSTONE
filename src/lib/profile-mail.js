const db=require('./db'),U=require('./util'),customer=require('./customer-mail'),alerts=require('./store-alerts');
function status(uid){
  const signup=db.prepare("SELECT updated AS created_at,status,attempts FROM store_alerts WHERE kind='signup' AND user_id=? ORDER BY id DESC LIMIT 1").get(uid);
  const last=kind=>db.prepare('SELECT m.status,m.created_at,r.message_id,r.recipient,r.smtp_code FROM customer_mail m LEFT JOIN customer_receipts r ON r.mail_id=m.id WHERE m.user_id=? AND m.kind=? ORDER BY m.id DESC LIMIT 1').get(uid,kind);
  const cfg=alerts.dashboard();
  const sender=String(process.env.SMTP_FROM_EMAIL||require('./settings')('email')||'').trim().toLowerCase();
  const login=String(process.env.SMTP_USER||'').trim().toLowerCase();
  const senderDomain=sender.split('@')[1]||'';
  const differentDomain=login.includes('@') && login.split('@')[1]!==senderDomain;
  return {senderDomain,differentDomain,explicitFrom:!!process.env.SMTP_FROM_EMAIL,notice:last('Notice'),welcome:last('Welcome'),login:last('Sign-in'),signup,to:cfg.to,on:cfg.signup,smtp:U.smtpOn()};
}
function send(req,res){
  const uid=Number(req.params.id),kind=req.body.kind;
  if(!['welcome','signup'].includes(kind)||!Number.isSafeInteger(uid))return res.sendStatus(400);
  const u=db.prepare("SELECT * FROM users WHERE id=? AND role='customer' AND status='active'").get(uid);
  if(!u)return res.sendStatus(404);
  const back=(type,msg)=>{res.flash(type,msg);res.redirect('/admin/customers/'+uid)};
  if(!U.smtpOn())return back('err','SMTP is not configured.');
  if(kind==='signup'&&!alerts.config().signup)return back('err','Enable new account alerts in Notifications first.');
  const inserted=kind==='welcome'?db.prepare(`INSERT INTO customer_mail(user_id,kind)
    SELECT ?,'Welcome' WHERE NOT EXISTS (SELECT 1 FROM customer_mail WHERE user_id=? AND kind='Welcome'
      AND (status IN ('Queued','Sending') OR created_at>=datetime('now','-1 minute')))`).run(uid,uid):
    db.prepare(`INSERT INTO store_alerts(user_id,kind)
    SELECT ?,'signup' WHERE NOT EXISTS (SELECT 1 FROM store_alerts WHERE user_id=? AND kind='signup'
      AND (status IN ('Waiting','Sending') OR updated>=datetime('now','-1 minute')))`).run(uid,uid);
  if(!inserted.changes)return back('err','Already queued or requested in the last minute. Refresh to check status.');
  U.log(req,'customer.mail.'+kind,'customer #'+uid);
  setImmediate(kind==='welcome'?customer.drain:alerts.drain);
  back('ok','Email queued. Refresh this page in a few seconds to check status.');
}
module.exports={status,send};
