const db=require('./db'),U=require('./util'),queue=require('./customer-mail');
function mount(router,guard,back){
 const path='/customers/:id/notice',permit=[guard('customers'),guard('marketing')];
 const customer=req=>db.prepare("SELECT id,name,email FROM users WHERE id=? AND status='active' AND role='customer'").get(req.params.id);
 router.get(path,...permit,(req,res)=>{
   const u=customer(req);if(!u)return res.sendStatus(404);
   res.set('Cache-Control','no-store').admin('notice',{title:'Send email',u,draft:null,smtp:U.smtpOn()});
 });
 router.post(path+'/preview',...permit,(req,res)=>{
   const u=customer(req);if(!u)return res.sendStatus(404);
   const subject=String(req.body.subject||'').trim(),body=String(req.body.message||'').trim();
   if(!subject||subject.length>120||/[\r\n]/.test(subject)||!body||body.length>5000)
     return back(req,res,'err','Enter a valid subject and message.','/admin/customers/'+u.id+'/notice');
   const token=U.token();
   db.prepare("DELETE FROM service_notices WHERE created<datetime('now','-30 minutes') AND mail_id IS NULL").run();
   db.prepare('INSERT INTO service_notices(token,uid,author,recipient,subject,body) VALUES(?,?,?,?,?,?)').run(token,u.id,req.user.id,u.email,subject,body);
   res.set('Cache-Control','no-store').admin('notice',{title:'Review email',u,draft:{token,subject,body},smtp:U.smtpOn()});
 });
 router.post(path+'/send',...permit,(req,res)=>{
   const u=customer(req);if(!u)return res.sendStatus(404);
   const to='/admin/customers/'+u.id;
   if(!U.smtpOn())return back(req,res,'err','Configure SMTP first.',to);
   const sent=db.transaction(()=>{
     const row=db.prepare(`SELECT token FROM service_notices WHERE uid=? AND author=? AND token=? AND recipient=?
       AND mail_id IS NULL AND created>=datetime('now','-30 minutes')`).get(u.id,req.user.id,String(req.body.token||''),u.email);
     if(!row)return false;
     const id=db.prepare("INSERT INTO customer_mail(user_id,kind) VALUES(?,'Notice')").run(u.id).lastInsertRowid;
     db.prepare('UPDATE service_notices SET mail_id=? WHERE token=?').run(id,row.token);
     return true;
   })();
   if(!sent)return back(req,res,'err','Already sent or preview expired. Review the recipient again.',to);
   U.log(req,'customer.notice','customer #'+u.id);
   setImmediate(queue.drain);
   back(req,res,'ok','Notice queued. Refresh to check email status.',to);
 });
}
module.exports={mount};
