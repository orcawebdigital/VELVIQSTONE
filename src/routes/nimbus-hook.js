'use strict';
// Notifications are wake-up signals only. Only an authenticated API lookup can update an order.
const crypto=require('node:crypto'),db=require('../lib/db'),S=require('../lib/settings'),NP=require('../lib/nimbus');
db.exec("CREATE TABLE IF NOT EXISTS np_refresh(order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, stamp INTEGER NOT NULL)");
function token(){
  const secret=process.env.NIMBUSPOST_WEBHOOK_SECRET||'';
  if(secret.trim().length<32)return '';
  return crypto.createHmac('sha256',secret).update('velviqstone:nimbuspost:notify:v1').digest('hex');
}
function url(){
  if(!token())return '';
  try{
    const u=new URL(process.env.NEXT_PUBLIC_APP_URL||process.env.APP_URL||'https://velviqstone.com');
    if(u.protocol==='https:')return u.origin+'/webhooks/nimbuspost/'+token();
  }catch{}
  return '';
}
function authorize(req,res,next){
  const key=token();
  if(!key||!NP.configured()||S('np_enabled')!=='1')return res.sendStatus(503);
  const candidate=String(req.params.key||'');
  if(!/^[a-f0-9]{64}$/.test(candidate)||!crypto.timingSafeEqual(Buffer.from(key),Buffer.from(candidate)))return res.sendStatus(403);
  next();
}
const stages="status IN ('confirmed','processing','packed','shipped','out_for_delivery')";
const active="np_booking='booked' AND COALESCE(tracking_no,'')<>'' AND "+stages;
const remember=db.prepare("INSERT OR IGNORE INTO np_refresh(order_id,due,stamp) VALUES(?,?,?)");
let running=false;
async function drain(){
  if(running||!NP.configured()||S('np_enabled')!=='1')return;
  running=true;
  try{
    const jobs=db.prepare('SELECT * FROM np_refresh WHERE due<=? ORDER BY due LIMIT 12').all(Date.now());
    for(const job of jobs){
      const id=job.order_id;
      if(!db.prepare('UPDATE np_refresh SET due=? WHERE order_id=? AND due<=?').run(Date.now()+90000,id,Date.now()).changes)continue;
      try{
        const o=db.prepare('SELECT * FROM orders WHERE id=? AND '+active).get(id);
        if(o)await NP.sync(o);
        db.prepare('DELETE FROM np_refresh WHERE order_id=?').run(id);
        if(o)S.set('np_last_verified',new Date().toISOString());
      }catch{
        if(job.tries>=3)db.prepare('DELETE FROM np_refresh WHERE order_id=?').run(id);
        else db.prepare('UPDATE np_refresh SET due=?,tries=tries+1 WHERE order_id=?').run(Date.now()+[30000,120000,300000][job.tries],id);
        console.warn('NimbusPost notification sync failed for order',id);
      }
    }
  }catch{console.warn('NimbusPost refresh queue unavailable')}
  finally{running=false}
}
function verify(req,res,next){
  const signature=req.get('x-nimbus-signature')||'';
  if(!Buffer.isBuffer(req.body)||!/^sha256=[0-9a-f]{64}$/.test(signature))return res.sendStatus(403);
  const expected=crypto.createHmac('sha256',process.env.NIMBUSPOST_WEBHOOK_SECRET).update(req.body).digest();
  if(!crypto.timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex')))return res.sendStatus(403);
  try{req.body=JSON.parse(req.body.toString('utf8'))}catch{return res.sendStatus(400)}
  if(req.get('x-nimbus-event')!=='tracking.updated')return res.sendStatus(204);
  if(String(req.get('x-nimbus-delivery')||'').startsWith('test_')){
    S.set('np_last_test',new Date().toISOString());
    return res.status(200).json({received:true});
  }
  next();
}
function receive(req,res){
  const body=req.body;
  if(!body||typeof body!=='object')return res.sendStatus(400);
  const now=Date.now();
  const ids=new Set(),awbs=new Set(),refs=new Set();
  function scan(x,depth=0){
    if(!x||typeof x!=='object'||depth>5)return;
    if(Array.isArray(x)){x.slice(0,100).forEach(t=>scan(t,depth+1));return}
    for(const [key,val] of Object.entries(x)){
      const k=key.toLowerCase().replace(/[_-]/g,'');
      if(['data','payload','shipment','shipments','tracking','trackingdata','order','events','event','entity','shipmentdetails'].includes(k))scan(val,depth+1);
      if(typeof val!=='string'&&typeof val!=='number')continue;
      const v=String(val).trim();
      if(!v||v.length>100)continue;
      if(['awb','awbnumber','awbno','awbcode','trackingnumber','trackingno','waybill'].includes(k))awbs.add(v);
      if(['ordernumber','orderref','merchantorderid','channelorderid'].includes(k))refs.add(v);
    }
  }
  scan(body);
  try{
    const lookup=db.prepare('SELECT id FROM orders WHERE tracking_no=? AND '+active);
    const byRef=db.prepare('SELECT id FROM orders WHERE ref=? AND '+active);
    for(const awb of [...awbs].slice(0,100))for(const row of lookup.all(awb))ids.add(row.id);
    if(!awbs.size)for(const ref of [...refs].slice(0,100)){const row=byRef.get(ref);if(row)ids.add(row.id)}
    S.set('np_last_notice',new Date().toISOString());
    for(const id of ids)remember.run(id,now,now);
    if(ids.size)setImmediate(drain);
    return res.status(200).json({received:true});
  }catch{return res.sendStatus(503)}
}
function mount(app,express,rateLimit){
  app.post('/webhooks/nimbuspost/:key',authorize,
    rateLimit({windowMs:60000,max:240,standardHeaders:true,legacyHeaders:false}),
    express.raw({type:()=>true,inflate:false,limit:'256kb'}),verify,receive,
    (err,req,res,next)=>res.sendStatus(err.status===413?413:400));
  setInterval(drain,15000).unref();
  setImmediate(drain);
}
module.exports={mount,url,authorize,verify,receive,drain};
