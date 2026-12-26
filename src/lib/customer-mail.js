const db=require('./db'),U=require('./util');
function login(uid,created){
  try{db.prepare('INSERT INTO customer_mail(user_id,kind) VALUES(?,?)').run(uid,created?'Welcome':'Sign-in');}
  catch(e){console.error('Customer mail queue unavailable',e.code);}
  if(!require('./ctx').getStore()?.db){
    setImmediate(drain);
    if(created)setImmediate(require('./store-alerts').drain);
  }
}
function offer(uid,cid){
  const u=db.prepare("SELECT * FROM users WHERE id=? AND role='customer' AND status='active'").get(uid);
  const c=db.prepare("SELECT code FROM coupons WHERE id=? AND audience IN ('personal','welcome')").get(cid);
  return u&&c&&require('./shop').couponCheck(c.code,null,u,u.email).coupon;
}
function resend(uid,cid){
  if(!offer(uid,cid))return false;
  return db.prepare(`INSERT INTO customer_mail(user_id,kind,coupon_id)
    SELECT ?,'Coupon',? WHERE NOT EXISTS(SELECT 1 FROM customer_mail WHERE user_id=? AND coupon_id=?
    AND (status IN ('Queued','Sending') OR created_at>datetime('now','-1 minute')))`).run(uid,cid,uid,cid).changes>0;
}
async function deliver(m){
  const u=db.prepare("SELECT name,email,created_at FROM users WHERE id=? AND status='active' AND role='customer'").get(m.user_id);
  if(!u||!/^\S+@\S+\.\S+$/.test(u.email)||/[,;<>]/.test(u.email))return 'Invalid or inactive account';
  const time=new Date((m.kind==='Welcome'?u.created_at:m.created_at).replace(' ','T')+'Z').toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST';
  let subject,body,plain;
  const name=String(u.name||'').trim();
  const greeting=/^[\p{L}\p{M} '-]{1,50}$/u.test(name)?'Hello '+name+',':'Hello,';
  if(m.kind==='Notice'){
    const n=db.prepare('SELECT subject,body,recipient FROM service_notices WHERE mail_id=? AND uid=?').get(m.id,m.user_id);
    if(!n||n.recipient!==u.email)return 'Skipped · recipient changed';
    subject=n.subject;
    plain=n.body;
  }else if(m.kind==='Coupon'){
    const c=offer(m.user_id,m.coupon_id);
    if(!c)return 'Skipped · unavailable';
    subject='Your VELVIQSTONE coupon';
    body='<p>A coupon has been added to your account.</p><h2>'+U.esc(c.code)+'</h2><p>'+
      (c.type==='percent'?c.value+'% off':c.type==='fixed'?U.rupees(c.value*100)+' off':'Free shipping')+
      (c.min_order?' · Minimum order '+U.rupees(c.min_order):'')+'</p><p>Sign in and open My Coupons to see the terms and apply it.</p>';
  }else{
    const welcome=m.kind==='Welcome';
    subject=welcome?'Welcome to VELVIQSTONE':'New sign-in to VELVIQSTONE';
    if(welcome)plain=greeting+'\n\nYour VELVIQSTONE account was created on '+time+'. You can now view your orders and manage saved addresses in your profile.\n\nIf you did not create this account, please contact our support team.\n\nVELVIQSTONE';
    else body='<p>'+'Your account was signed in'+' on '+time+'.</p><p>If this was you, no action is needed. Otherwise, visit velviqstone.com directly to secure your account or contact support.</p>';
  }
  if(!U.smtpOn())return 'SMTP not configured';
  const info={text:plain??('VELVIQSTONE\n\n'+body.replace(/<br\s*\/?>|<\/(?:p|h2)>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,'&'))};
  const ok=await U.mail({address:u.email},subject,plain!==undefined?undefined:'<div style="font:16px/1.6 Arial;color:#111d50"><strong>VELVIQSTONE</strong>'+body+'</div>',info);
  if(ok){
    try{db.prepare('INSERT OR REPLACE INTO customer_receipts(mail_id,message_id,smtp_code,recipient) VALUES(?,?,?,?)')
        .run(m.id,info.messageId||'',info.reply||'',u.email);}
    catch(e){console.error('Mail receipt unavailable',e.code);}
  }
  return ok?'SMTP accepted':'Failed · '+(info.code||'check SMTP logs');
}
let busy=false,started=false;
async function drain(){
  if(busy||require('./ctx').getStore()?.db)return;
  busy=true;
  try{
    db.prepare("UPDATE customer_mail SET status='Unknown · interrupted' WHERE status='Sending' AND claimed_at<datetime('now','-10 minutes')").run();
    db.prepare("UPDATE customer_mail SET status='Expired before delivery' WHERE status='Queued' AND created_at<datetime('now','-24 hours')").run();
    for(let i=0;i<12;i++){
      const m=db.prepare("SELECT * FROM customer_mail WHERE status='Queued' ORDER BY id LIMIT 1").get();
      if(!m)break;
      if(!db.prepare("UPDATE customer_mail SET status='Sending',claimed_at=CURRENT_TIMESTAMP WHERE id=? AND status='Queued'").run(m.id).changes)continue;
      let status;
      try{status=await deliver(m)}catch{status='Failed · mail error'}
      db.prepare('UPDATE customer_mail SET status=? WHERE id=?').run(status,m.id);
    }
  }catch(e){console.error('Customer mail processing error',e.code)}
  finally{busy=false}
}
function start(){if(started)return;started=true;setInterval(drain,3000).unref();void drain();}
module.exports={login,resend,start,drain};