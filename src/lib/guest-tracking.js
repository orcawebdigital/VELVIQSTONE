'use strict';
const db=require('./db'),U=require('./util'),S=require('./settings');
const recent=new Map();
function allowed(key,limit){
  const now=Date.now();
  if(recent.size>2000)for(const [k,v] of recent)if(v.end<=now)recent.delete(k);
  let v=recent.get(key);
  if(!v||v.end<=now){v={n:0,end:now+900000};recent.set(key,v)}
  return ++v.n<=limit;
}
function phone(value){
  const digits=String(value||'').replace(/[\s()-]/g,'');
  return /^(?:\+?91)?[6-9]\d{9}$/.test(digits)?digits.slice(-10):'';
}
function sendLinks(email,mobile){
  if(!mobile||!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email)||!allowed('email:'+email,3))return;
  const rows=db.prepare("SELECT ref,created_at FROM orders WHERE email=? AND phone=? ORDER BY id DESC LIMIT 5").all(email,'+91'+mobile);
  if(!rows.length)return;
  let base='https://velviqstone.com';
  try{const u=new URL(process.env.NEXT_PUBLIC_APP_URL||process.env.APP_URL);if(u.protocol==='https:')base=u.origin}catch{}
  const links=rows.map(o=>'<li><a href="'+U.esc(base+'/track-order?ref='+encodeURIComponent(o.ref))+'">'+U.esc(o.ref)+'</a> · '+U.esc(o.created_at.slice(0,10))+'</li>').join('');
  U.mail(email,'Your VELVIQSTONE order numbers','<h2>Find your orders</h2><p>Open an order and enter your checkout phone or email to see its status.</p><ul>'+links+'</ul><p>If you did not request this email, you can ignore it.</p>');
}
module.exports=(req,res)=>{
  const b=req.body||{},posted=req.method==='POST';
  let ref=String(b.ref||req.query.ref||'').trim().toUpperCase().slice(0,80);
  const who=String(b.who||'').trim().toLowerCase(),mobile=phone(b.mobile);
  const refs=Array.isArray(req.session?.orders)?req.session.orders.slice(-30):[];
  let order=null,events=[],err='',notice='',matches=[];
  const recover=posted&&['device','email'].includes(b.find);
  res.set('Cache-Control','private, no-store');
  if(posted&&!allowed('ip:'+req.ip,35))err='Please wait 15 minutes before trying again.';
  else if(posted&&b.find==='email'){
    sendLinks(String(b.email||'').trim().toLowerCase().slice(0,254),mobile);
    notice='If both details match, we will email your recent order numbers. Check your spam folder too.';
  }else if(posted&&b.find==='device'){
    if(mobile&&refs.length){
      const marks=refs.map(()=>'?').join(',');
      matches=db.prepare("SELECT ref,created_at FROM orders WHERE user_id IS NULL AND phone=? AND ref IN ("+marks+") ORDER BY id DESC LIMIT 10").all('+91'+mobile,...refs);
    }
    if(!matches.length)err='No matching guest order in this browser session. Try email recovery or contact support.';
  }else if(posted){
    const o=ref&&db.prepare('SELECT * FROM orders WHERE ref=?').get(ref);
    if(o&&who&&(String(o.email||'').toLowerCase()===who||(phone(who)&&phone(o.phone)===phone(who)))){
      order=o;events=db.prepare('SELECT * FROM order_events WHERE order_id=? AND visible=1 ORDER BY id DESC').all(o.id);
    }else err='Check your order number and the phone number or email entered at checkout.';
  }
  res.page('track',{order,events,err,ref,notice,matches,recover,seo:{title:'Track Your Order | VELVIQSTONE',noindex:true}});
};
