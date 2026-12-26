const db=require('./db'),S=require('./settings'),U=require('./util'),Shop=require('./shop');
const valid=email=>typeof email==='string' && email.length<=254 && /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email);
const config=()=>db.prepare('SELECT * FROM store_alert_config WHERE id=1').get();
function recipient(c){return (c.recipient||S('email')||'').trim()}
function dashboard(){
  const c=config();
  return {...c,to:recipient(c),recent:db.prepare('SELECT kind,status,updated FROM store_alerts ORDER BY updated DESC,id DESC LIMIT 12').all()};
}
function save(req,res){
  const b=req.body,email=String(b.recipient||'').trim(),delay=Number(b.delay);
  if((email&&!valid(email))||!Number.isInteger(delay)||delay<5||delay>1440){
    res.flash('err','Check the email and enter a delay of 5–1440 minutes.');return res.redirect('/admin/notifications');
  }
  db.transaction(()=>{
    db.prepare('UPDATE store_alert_config SET recipient=?,signup=?,checkout=?,delay=? WHERE id=1').run(email,b.signup?1:0,b.checkout?1:0,delay);
    for(const kind of ['signup','checkout'])if(!b[kind])
      db.prepare("DELETE FROM store_alerts WHERE kind=? AND status='Waiting'").run(kind);
  })();
  U.log(req,'owner.email.settings','Store notifications');
  res.flash('ok','Store alerts saved.');res.redirect('/admin/notifications');
}
function key(req){
  return req.user?'u'+req.user.id:'g'+require('./cart-activity').visitor(req);
}
function clear(req){
  return db.prepare("DELETE FROM store_alerts WHERE basket=? AND status='Waiting'").run(key(req));
}
function progress(req,res){
  const cfg=config(),email=String(req.user?.email||req.body?.email||'').trim().toLowerCase();
  if(!cfg.checkout || req.user && req.user.role!=='customer'|| !req.user && S('guest_checkout')!=='1')return res.sendStatus(204);
  if(req.body?.complete===false){
    if(clear(req).changes)require('./cart-activity').record(req,'incomplete');
    return res.sendStatus(204);
  }
  if(!req.session.cart?.length||req.body?.complete!==true||!valid(email)||req.session.checkoutAfter==null)return res.sendStatus(204);
  const t=Shop.totals(req.session.cart,req.session.coupon,req.user,email);
  if(!t.lines.length)return res.sendStatus(204);
  const basket=key(req),uid=req.user?.id||null;
  if(db.prepare('SELECT 1 FROM orders WHERE id>? AND (user_id=? OR lower(email)=?) LIMIT 1').get(req.session.checkoutAfter,uid,email))return res.sendStatus(204);
  require('./cart-activity').record(req,'address','',t);
  const items=t.lines.slice(0,40).map(l=>({name:l.name,variant:l.variant,qty:l.qty}));
  // Same session/account updates its pending checkout. Suppress repeat notices for 24h.
  db.prepare(`INSERT INTO store_alerts(kind,user_id,email,basket,details)
    VALUES('checkout',?,?,?,?)
    ON CONFLICT(basket) DO UPDATE SET email=excluded.email,details=excluded.details,updated=CURRENT_TIMESTAMP,
      status='Waiting',attempts=0,retry_at=NULL
    WHERE status='Waiting' OR updated<datetime('now','-1 day')`).run(uid,email,basket,JSON.stringify({items,total:t.total}));
  res.sendStatus(204);
}
function compose(a){
  const u=a.user_id?db.prepare("SELECT name,email,created_at FROM users WHERE id=? AND role='customer' AND status='active'").get(a.user_id):null;
  if(a.user_id&&!u)return null;
  const who=u?'Customer #'+a.user_id+' · '+U.esc(u.name)+' · '+U.esc(u.email):'Guest · '+U.esc(a.email)+' (unverified)';
  const time=new Date((a.kind==='signup'?u.created_at:a.updated).replace(' ','T')+'Z').toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST';
  const signup=a.kind==='signup';
  let subject=signup?'New customer account':'Incomplete checkout';
  let body='<p>'+who+'</p><p>'+time+'</p>';
  if(!signup){
    const p=JSON.parse(a.details);
    body+='<p>Shipping details were filled in, but no order has been created.</p><ul>'+
      p.items.map(i=>'<li>'+U.esc(i.name)+(i.variant?' · '+U.esc(i.variant):'')+' × '+i.qty+'</li>').join('')+
      '</ul><p>Checkout total <b>'+U.rupees(p.total)+'</b></p>';
  }
  return {subject:'VELVIQSTONE · '+subject,html:'<div style="font:16px/1.5 Arial;color:#111d50"><h2>'+subject+'</h2>'+body+'</div>'};
}
let busy=false,started=false;
async function drain(){
  if(busy||require('./ctx').getStore()?.db)return;
  busy=true;
  try{
    const c=config(),to=recipient(c);
    db.exec(`DELETE FROM cart_activity WHERE created<datetime('now','-30 days'); DELETE FROM store_alerts WHERE updated<datetime('now','-7 days');
      UPDATE store_alerts SET status='Interrupted',email=NULL,details=NULL WHERE status='Sending' AND retry_at<CURRENT_TIMESTAMP;`);
    const rows=db.prepare(`SELECT id FROM store_alerts WHERE status='Waiting' AND (retry_at IS NULL OR retry_at<=CURRENT_TIMESTAMP)
      AND ((kind='signup' AND ?=1) OR (kind='checkout' AND ?=1 AND updated<=datetime('now',?))) ORDER BY id LIMIT 12`).all(c.signup,c.checkout,'-'+c.delay+' minutes');
    for(const row of rows){
      const a=db.prepare(`UPDATE store_alerts SET status='Sending',retry_at=datetime('now','+15 minutes'),attempts=attempts+1
        WHERE id=? AND status='Waiting' AND (kind='signup' OR updated<=datetime('now',?)) RETURNING *`).get(row.id,'-'+c.delay+' minutes');
      if(!a)continue;
      let status='Failed';const info={};
      try{
        const msg=compose(a);
        if(!msg)status='Skipped';
        else if(!valid(to)||!U.smtpOn())status='Check email / SMTP';
        else if(await U.mail({address:to},msg.subject,msg.html,info))status='SMTP accepted';
      }catch{status='Failed'}
      if(status==='Failed'&&a.attempts<3)
        db.prepare("UPDATE store_alerts SET status='Waiting',retry_at=datetime('now','+5 minutes') WHERE id=?").run(a.id);
      else db.prepare("UPDATE store_alerts SET status=?,email=NULL,details=NULL,retry_at=NULL WHERE id=?").run(status==='Failed'&&info.code?'Failed · '+info.code:status,a.id);
    }
  }catch(e){console.error('Store alert queue',e.code)}
  finally{busy=false}
}
function start(){if(started)return;started=true;void drain();setInterval(drain,15000).unref()}
module.exports={config,dashboard,save,clear,progress,start,drain};
