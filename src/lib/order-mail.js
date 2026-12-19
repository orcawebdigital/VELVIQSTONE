'use strict';
const db=require('./db'),S=require('./settings'),U=require('./util'),ctx=require('./ctx');
const esc=U.esc;
const delivery={
 shipped:['Your order has shipped','Your parcel is on its way.'],
 out_for_delivery:['Out for delivery','Your parcel is out for delivery.'],
 delivered:['Order delivered','Your courier marked this parcel as delivered. If you have not received it, contact the store.']
};
// Each notification is saved with its order, independent of SMTP availability.
db.exec(`CREATE TABLE IF NOT EXISTS order_mail(
 id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 event TEXT NOT NULL,recipient TEXT NOT NULL,attempts INTEGER DEFAULT 0,
 due INTEGER DEFAULT 0,done INTEGER DEFAULT 0,UNIQUE(order_id,event,recipient)
);
CREATE INDEX IF NOT EXISTS order_mail_due ON order_mail(done,due);`);

function queue(id,event){
  if(ctx.getStore()?.db)return;
  const add=db.prepare('INSERT OR IGNORE INTO order_mail(order_id,event,recipient) VALUES(?,?,?)');
  for(const audience of ['admin','customer'])add.run(id,event,audience);
  // Start after the synchronous order transaction has committed.
  setImmediate(tick);
}
function origin(){
  try{
    const u=new URL(process.env.NEXT_PUBLIC_APP_URL||process.env.APP_URL||'https://velviqstone.com');
    if(u.protocol==='https:')return u.origin;
  }catch{}
  return 'https://velviqstone.com';
}
function compose(o,job){
  const admin=job.recipient==='admin',paid=job.event==='paid';
  const online=o.payment_method==='razorpay',wa=o.payment_method==='whatsapp';
  const method=online?'Razorpay':wa?'WhatsApp':'Cash on delivery';
  const update=delivery[job.event];
  const heading=update?(admin&&job.event==='shipped'?'Order shipped':update[0]):paid?'Payment received':admin?'New order':'We received your order';
  let state=paid?'Payment verified.':online?'Payment pending. This is not a payment receipt.':wa?
    (admin?'Awaiting WhatsApp confirmation.':'Send your order on WhatsApp to confirm it with the store.'):
    'Cash on delivery. Payment is due on arrival.';
  if(!paid&&o.status==='cancelled')state='This order has been cancelled.';
  if(update)state=(admin?'NimbusPost shipment update for this customer.':update[1])+'<br>Courier: '+esc(o.courier||'NimbusPost')+' · AWB '+esc(o.tracking_no);
  const ref=esc(o.ref),total=U.rupees(o.total);
  const items=JSON.parse(o.items).map(i=>'<li>'+esc(i.name)+(i.variant?' · '+esc(i.variant):'')+' × '+Number(i.qty)+' — '+U.rupees(i.unit*i.qty)+'</li>').join('');
  const url=origin()+(admin?'/admin/orders/'+Number(o.id):'/track-order?ref='+encodeURIComponent(o.ref));
  const tracking=db.prepare("SELECT value FROM settings WHERE key='hidden_page:/track-order'").get()?.value!=='1';
  const details=admin?'<p>'+esc(o.name)+' · '+esc(o.phone)+'<br>'+esc(o.email)+'</p>':'<p>Hi '+esc(o.name)+',</p>';
  const cta=admin||tracking?'<p><a href="'+esc(url)+'" style="display:inline-block;background:#101944;color:#fff;padding:12px 19px;border-radius:8px;text-decoration:none">'+(admin?'View order in admin':'Track order')+'</a></p>':'';
  const hint=admin?'':tracking?'No account needed. Use the email or phone number entered at checkout.':'Contact '+esc(S('email'))+' with your order reference for updates.';
  const brand=String(S('brand_name')||'VELVIQSTONE');
  const subject=[heading,o.ref,method,total].join(' · ').replace(/[\r\n]/g,' ');
  return {to:admin?S('email'):o.email,subject,html:
    '<div style="max-width:540px;margin:auto;font:15px/1.6 Arial;color:#101944;border-top:4px solid #c79d34;padding:20px"><b>'+esc(brand)+'</b><h2>'+heading+'</h2>'+details+
    '<p>Order reference <b>'+ref+'</b><br>'+method+' · <b>'+total+'</b></p><p>'+state+'</p><ul>'+items+'</ul><p>Subtotal '+U.rupees(o.subtotal)+(o.discount?'<br>Discount −'+U.rupees(o.discount):'')+'<br>Shipping '+(o.shipping?U.rupees(o.shipping):'Free')+'<br><b>Total '+total+'</b></p>'+cta+'<p>'+hint+'</p></div>'};
}
let running=false;
async function deliver(job){
  const now=Date.now();
  if(!db.prepare('UPDATE order_mail SET due=? WHERE id=? AND done=0 AND due<=?').run(now+600000,job.id,now).changes)return;
  const o=db.prepare('SELECT * FROM orders WHERE id=?').get(job.order_id);
  let ok=!o || (job.event==='placed' && o.payment_method==='razorpay' && o.payment_status==='paid' &&
     !!db.prepare("SELECT id FROM order_mail WHERE order_id=? AND event='paid' AND recipient=?").get(o.id,job.recipient));
  if(o && delivery[job.event] && o.status!==job.event)ok=true;
  if(!ok){
    try{
      const m=compose(o,job);
      if(/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(m.to||''))ok=await U.mail(m.to,m.subject,m.html);
    }catch{ok=false}
  }
  if(ok)db.prepare('UPDATE order_mail SET done=1 WHERE id=?').run(job.id);
  else{
    const delay=[60000,300000,900000,3600000,10800000,21600000][job.attempts];
    db.prepare('UPDATE order_mail SET attempts=attempts+1,due=?,done=? WHERE id=?').run(Date.now()+(delay||0),delay?0:2,job.id);
    console.warn('Order email failed',job.order_id,job.event,job.recipient,delay?'retry scheduled':'retries exhausted');
  }
}
async function tick(){
  if(running||ctx.getStore()?.db||!U.smtpOn())return;
  running=true;
  try{
    const jobs=db.prepare('SELECT * FROM order_mail WHERE done=0 AND due<=? ORDER BY id LIMIT 10').all(Date.now());
    for(let i=0;i<jobs.length;i+=2)await Promise.all(jobs.slice(i,i+2).map(deliver));
  }catch(e){console.warn('Order email worker:',e.message)}
  finally{running=false}
}
setInterval(tick,15000).unref();
module.exports={queue,tick,compose};
