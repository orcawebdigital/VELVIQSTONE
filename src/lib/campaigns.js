const db=require('./db'),U=require('./util'),S=require('./settings'),Shop=require('./shop');
db.exec(`
CREATE TABLE IF NOT EXISTS email_campaigns(
 id INTEGER PRIMARY KEY AUTOINCREMENT,author INTEGER REFERENCES users(id) ON DELETE SET NULL,
 subject TEXT NOT NULL,body TEXT NOT NULL,code TEXT,mode TEXT NOT NULL,
 state TEXT DEFAULT 'Draft',created TEXT DEFAULT CURRENT_TIMESTAMP,sent TEXT);
CREATE TABLE IF NOT EXISTS campaign_delivery(
 id INTEGER PRIMARY KEY AUTOINCREMENT,campaign INTEGER NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
 subscriber INTEGER REFERENCES subscribers(id) ON DELETE SET NULL,
 token TEXT UNIQUE NOT NULL,status TEXT NOT NULL DEFAULT 'Pending',claimed TEXT,UNIQUE(campaign,subscriber));
CREATE INDEX IF NOT EXISTS campaign_pending ON campaign_delivery(status,campaign,id);
CREATE INDEX IF NOT EXISTS campaign_sub ON campaign_delivery(subscriber);
CREATE TRIGGER IF NOT EXISTS subscriber_removed AFTER DELETE ON subscribers BEGIN
 UPDATE users SET marketing=0 WHERE role='customer' AND email=OLD.email;
END;
`);
const valid=v=>typeof v==='string'&&v.length<=254&&/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(v);
const source=`SELECT s.id,s.email,u.id uid,u.name,u.role,u.status FROM subscribers s
 LEFT JOIN users u ON u.email=s.email WHERE s.consent=1 AND
 (u.id IS NULL OR (u.role='customer' AND u.status='active'))`;
function eligible(r,code){
 if(!r||!valid(r.email))return false;
 return !code || !!Shop.couponCheck(code,null,r.uid?{id:r.uid,role:r.role}:null,r.email).coupon;
}
function base(){
 try{const url=new URL(process.env.NEXT_PUBLIC_APP_URL||process.env.APP_URL||'https://velviqstone.com');
 if(url.protocol==='https:')return url.origin;}catch{}
 return 'https://velviqstone.com';
}
function render(c,token){
 const origin=U.esc(base()),esc=U.esc;
 const card=c.code?'<div style="text-align:center;padding:18px;border:1px dashed #b89a52;background:#fffbf1"><small>YOUR COUPON</small><div style="font-size:23px;letter-spacing:2px"><strong>'+esc(c.code)+'</strong></div><small>Enter at checkout · Offer terms apply</small></div>':'';
 return '<div style="max-width:560px;margin:12px auto;padding:24px;background:white;color:#111b46;border:1px solid #dfd6c5;font:15px/1.65 Arial;overflow-wrap:anywhere">'+
 '<div style="text-align:center;letter-spacing:3px;font:20px Georgia">VELVIQSTONE</div><hr style="border:0;border-top:1px solid #bd9c52"><h2 style="font:26px Georgia">'+esc(c.subject)+'</h2><p>'+esc(c.body).replace(/\r?\n/g,'<br>')+'</p>'+card+
 '<p style="text-align:center"><a href="'+origin+'/shop" style="display:inline-block;padding:11px 24px;color:white;background:#111b46;text-decoration:none">Shop now</a></p>'+
 '<small style="color:#575d70">You opted in to VELVIQSTONE offers. '+(token?'<a href="'+origin+'/unsubscribe-offers?t='+token+'">Unsubscribe</a>':'Unsubscribe')+'</small></div>';
}
const history=()=>db.prepare(`SELECT c.id,c.subject,c.state,c.sent,count(d.id) total,
 sum(d.status='SMTP accepted') accepted,sum(d.status='Failed') failed,sum(d.status='Skipped') skipped,
 sum(d.status='Unknown') uncertain FROM email_campaigns c JOIN campaign_delivery d ON d.campaign=c.id
 WHERE c.state!='Draft' GROUP BY c.id ORDER BY c.id DESC LIMIT 30`).all();
function mount(router,guard,back){
 const path='/admin/subscribers',permit=guard('marketing');
 const fail=(req,res,msg)=>back(req,res,'err',msg,path);
 router.get('/subscribers',permit,(req,res)=>{
   const rows=db.prepare(`SELECT s.id,s.email,s.created_at,u.name,u.id uid,coalesce(o.n,0) orders
     FROM subscribers s LEFT JOIN users u ON u.email=s.email
     LEFT JOIN (SELECT user_id,count(*) n FROM orders WHERE status='delivered' AND coalesce(payment_status,'')!='refunded' GROUP BY user_id) o ON o.user_id=u.id
     WHERE s.consent=1 AND (u.id IS NULL OR (u.role='customer' AND u.status='active')) ORDER BY s.id DESC`).all().filter(r=>valid(r.email));
   const access=require('../routes/admin').can(req.user,'customers');
   if(!access)for(const r of rows){delete r.name;delete r.orders;delete r.uid}
   res.set('Cache-Control','private, no-store');
   if(req.query.export)return res.type('text/csv').attachment('subscribers.csv').send(U.csv([['Email','Subscribed']].concat(rows.map(r=>[r.email,r.created_at]))));
   const codes=db.prepare("SELECT code,audience FROM coupons WHERE active=1 ORDER BY code").all();
   const selected=access?Number(req.query.customer)||0:0;
   const others=access?db.prepare(`SELECT u.id uid,u.name,u.email FROM users u WHERE role='customer' AND status='active'
     AND NOT EXISTS(SELECT 1 FROM subscribers s WHERE s.email=u.email AND s.consent=1) ORDER BY u.name,u.id`).all():[];
   res.admin('subscribers',{selected,others,title:'Marketing · Email campaigns',rows,codes,access,history:history(),smtp:U.smtpOn()});
 });
 router.post('/campaigns/preview',permit,(req,res)=>{
   const b=req.body,subject=String(b.subject||'').trim(),body=String(b.message||'').trim(),code=String(b.code||'').trim();
   if(!subject||subject.length>120||/[\r\n]/.test(subject)||!body||body.length>5000)return fail(req,res,'Enter a subject and message within the limits.');
   if(!['all','selected','orders'].includes(b.mode))return fail(req,res,'Choose who should receive this email.');
   let audience=db.prepare(source).all(),mode='All subscribers';
   if(b.mode==='selected'){
     const ids=new Set([].concat(b.people||[]).map(Number));
     audience=audience.filter(r=>ids.has(r.id));mode='Selected subscribers';
   }
   if(b.mode==='orders'){
     if(!require('../routes/admin').can(req.user,'customers'))return res.sendStatus(403);
     const n=Number(b.orders);
     if(!String(b.orders||'').trim()||!Number.isSafeInteger(n)||n<0||n>100000||!['gt','gte','eq'].includes(b.op))return fail(req,res,'Check the delivered order filter.');
     const counts=new Map(db.prepare("SELECT user_id,count(*) n FROM orders WHERE status='delivered' AND coalesce(payment_status,'')!='refunded' GROUP BY user_id").all().map(r=>[r.user_id,r.n]));
     audience=audience.filter(r=>{const k=counts.get(r.uid)||0;return r.uid&&(b.op==='gt'?k>n:b.op==='eq'?k===n:k>=n)});
     mode='Delivered orders '+({gt:'>',gte:'≥',eq:'='})[b.op]+' '+n;
   }
   const people=audience.filter(r=>eligible(r,code));
   if(!people.length)return fail(req,res,'No eligible recipients. Check the selection, coupon dates and coupon audience.');
   const id=db.transaction(()=>{
     const mid=db.prepare('INSERT INTO email_campaigns(author,subject,body,code,mode) VALUES(?,?,?,?,?)').run(req.user.id,subject,body,code,mode).lastInsertRowid;
     const insert=db.prepare('INSERT INTO campaign_delivery(campaign,subscriber,token) VALUES(?,?,?)');
     for(const r of people)insert.run(mid,r.id,U.token());
     return mid;
   })();
   res.set('Cache-Control','private, no-store').admin('campaign-preview',{title:'Review email campaign',id,mode,people,excluded:audience.length-people.length,html:render({subject,body,code}),smtp:U.smtpOn()});
 });
 router.post('/campaigns/:id/send',permit,(req,res)=>{
   if(!U.smtpOn())return fail(req,res,'Configure SMTP first.');
   const done=db.prepare(`UPDATE email_campaigns SET state='Queued',sent=CURRENT_TIMESTAMP WHERE id=? AND author=? AND state='Draft'
      AND created>=datetime('now','-30 minutes')`).run(req.params.id,req.user.id);
   if(!done.changes)return fail(req,res,'Already submitted or preview expired. Check campaign history.');
   U.log(req,'campaign.send','Campaign #'+req.params.id);setImmediate(drain);
   back(req,res,'ok','Campaign queued. Refresh the history for progress.',path);
 });
 router.post('/campaigns/:id/stop',permit,(req,res)=>{
   db.prepare("UPDATE email_campaigns SET state='Stopped' WHERE id=? AND state='Queued'").run(req.params.id);
   back(req,res,'ok','Pending sends stopped. An email already in progress may still arrive.',path);
 });
}
function preferences(app){
 const lookup=t=>typeof t==='string'&&/^[a-f0-9]{48}$/.test(t)&&db.prepare(`SELECT d.subscriber id FROM campaign_delivery d JOIN email_campaigns c ON c.id=d.campaign WHERE d.token=? AND c.sent IS NOT NULL`).get(t);
 app.get('/unsubscribe-offers',(req,res)=>{
   const t=req.query.t,ok=lookup(t);
   res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main style="margin:10% auto;max-width:440px;padding:20px;font:17px Arial;color:#151e42"><h2>VELVIQSTONE</h2>'+(ok?.id?'<p>Stop promotional emails? Order and account emails will continue.</p><form method="post" action="/unsubscribe-offers"><input type="hidden" name="token" value="'+t+'"><input type="hidden" name="_csrf" value="'+U.esc(req.session.csrf)+'"><button style="padding:12px">Unsubscribe</button></form>':'This link is inactive.')+'</main>');
 });
 app.post('/unsubscribe-offers',(req,res)=>{
   const r=lookup(req.body.token);if(!r)return res.sendStatus(400);
   if(r.id)db.prepare('DELETE FROM subscribers WHERE id=?').run(r.id);
   res.send('You have unsubscribed from VELVIQSTONE offers.');
 });
}
let busy=false;
async function drain(){
 if(busy||require('./ctx').getStore()?.db)return;
 busy=true;
 try{
   db.exec(`DELETE FROM email_campaigns WHERE state='Draft' AND created<datetime('now','-30 minutes');
     UPDATE campaign_delivery SET status='Unknown' WHERE status='Sending' AND claimed<datetime('now','-15 minutes');`);
   for(let i=0;i<5;i++){
     const job=db.prepare(`UPDATE campaign_delivery SET status='Sending',claimed=CURRENT_TIMESTAMP WHERE id=(
       SELECT d.id FROM campaign_delivery d JOIN email_campaigns c ON c.id=d.campaign
       WHERE c.state='Queued' AND d.status='Pending' ORDER BY d.campaign,d.id LIMIT 1) AND status='Pending' RETURNING *`).get();
     if(!job)break;
     let status='Skipped';
     try{
       const c=db.prepare('SELECT * FROM email_campaigns WHERE id=?').get(job.campaign);
       const r=db.prepare(source+' AND s.id=?').get(job.subscriber);
       if(c.state==='Queued'&&eligible(r,c.code))status=await U.mail({address:r.email},c.subject,render(c,job.token))?'SMTP accepted':'Failed';
     }catch{status='Failed'}
     db.prepare('UPDATE campaign_delivery SET status=? WHERE id=?').run(status,job.id);
   }
   db.prepare(`UPDATE email_campaigns SET state='Finished' WHERE state='Queued' AND NOT EXISTS
     (SELECT 1 FROM campaign_delivery d WHERE d.campaign=email_campaigns.id AND status IN ('Pending','Sending'))`).run();
 }catch(e){console.error('Campaign worker',e.code)}
 finally{busy=false}
}
function start(){setInterval(drain,15000).unref();void drain()}
module.exports={mount,preferences,start,drain};