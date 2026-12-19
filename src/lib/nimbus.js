'use strict';
const S=require('./settings'), db=require('./db'), Shop=require('./shop');
const NP=module.exports={};
const api='https://api.nimbuspost.com/v1/';
const key=()=>String(process.env.NIMBUSPOST_API_KEY||'').trim();
NP.mode=()=>key()?'API key ('+(process.env.NIMBUSPOST_KEY_HEADER||'Bearer')+')':'Partners login';
NP.configured=()=>Boolean(key()||(process.env.NIMBUSPOST_EMAIL && process.env.NIMBUSPOST_PASSWORD));
function headers(token){
  const format=key()?String(process.env.NIMBUSPOST_KEY_HEADER||'Bearer').toLowerCase():'bearer';
  if(format==='bearer')return {Authorization:'Bearer '+token};
  if(format==='x-api-key'||format==='np-api-key')return {[format]:token};
  throw Error('Check NIMBUSPOST_KEY_HEADER with NimbusPost support.');
}
NP.fetch=(...args)=>fetch(...args);
let session,until=0;
async function request(path,data,bearer){
  const response=await NP.fetch(api+path,{method:data?'POST':'GET',redirect:'error',
    headers:{'Content-Type':'application/json',...(bearer?headers(bearer):{})},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(18000)});
  if(response.status===401||response.status===403){
    until=0;
    throw Error(key()?'Key rejected. Confirm the Partners API host, key type and permissions with NimbusPost.':'Partners login or permissions rejected.');
  }
  const j=await response.json().catch(()=>{throw Error('Invalid response from NimbusPost. Check API access.')});
  if(!response.ok || ![true,1,'true','1'].includes(j.status)||!j.data)
    throw Error(path==='users/login'?'NimbusPost Partners login failed. Check API access and credentials.':'NimbusPost rejected the request. Check courier, address and wallet in NimbusPost.');
  return j.data;
}
NP.login=async(force=false)=>{
  if(!NP.configured()) throw Error('Set NimbusPost credentials in Hostinger first.');
  if(key())return key();
  if(!force && Date.now()<until)return session;
  const r=await request('users/login',{email:process.env.NIMBUSPOST_EMAIL,password:process.env.NIMBUSPOST_PASSWORD});
  const token=typeof r==='string'?r:r.token;
  if(!token)throw Error('No NimbusPost token received.');
  session=token;until=Date.now()+7200000;return session;
};
NP.payload=(o,courier)=>{
  const a=JSON.parse(o.address),phone=n=>String(n||'').replace(/\D/g,'').slice(-10);
  const pickup={warehouse_name:S('np_warehouse'),name:S('np_name'),address:S('np_address'),city:S('np_city'),state:S('np_state'),pincode:S('np_pin'),phone:phone(S('np_phone'))};
  if(!Object.values(pickup).every(Boolean)||!/^\d{6}$/.test(pickup.pincode)||pickup.phone.length!==10)throw Error('Complete NimbusPost pickup settings first.');
  const size=[S('np_weight'),S('np_length'),S('np_width'),S('np_height')].map(Number);
  if(!size.every(x=>Number.isFinite(x)&&x>0))throw Error('Check parcel size and weight.');
  if(!/^\d+$/.test(courier)||o.ref.length>20)throw Error('Choose a courier and check the order reference.');
  if(o.payment_status!=='paid' && !(o.payment_status==='unpaid' && o.payment_method==='cod'))throw Error('Confirm payment first. Only COD orders can ship unpaid.');
  return {order_number:o.ref,payment_type:o.payment_status==='paid'?'prepaid':'cod',order_amount:o.total/100,
    shipping_charges:o.shipping/100,discount:o.discount/100,cod_charges:0,
    package_weight:Math.ceil(size[0]),package_length:size[1],package_breadth:size[2],package_height:size[3],
    request_auto_pickup:'yes',pickup,courier_id:String(courier),is_insurance:'0',
    consignee:{name:o.name,address:a.line1,address_2:[a.line2,a.landmark].filter(Boolean).join(', '),city:a.city,state:a.state,pincode:String(a.pincode),phone:phone(o.phone)},
    order_items:JSON.parse(o.items).map(i=>({name:i.name,qty:String(i.qty),price:(i.unit/100).toFixed(2),sku:i.sku||String(i.pid)}))};
};
NP.couriers=async()=>{
  const list=await request('courier',null,await NP.login());
  if(!Array.isArray(list))throw Error('Courier list unavailable.');
  return list.filter(x=>/^\d+$/.test(x.id)&&x.name).map(x=>({id:String(x.id),name:String(x.name)}));
};
NP.book=async(o,id)=>{
  const body=NP.payload(o,id),token=await NP.login();
  if(key()&&!(await NP.couriers()).some(c=>c.id===String(id)))throw Error('Select a courier enabled for this account.');
  if(!db.prepare("UPDATE orders SET np_booking='pending' WHERE id=? AND status=? AND payment_status=? AND COALESCE(np_booking,'')='' AND COALESCE(sr_shipment_id,'')='' AND COALESCE(tracking_no,'')=''").run(o.id,o.status,o.payment_status).changes)throw Error('Already booked, changed or in progress. Refresh the order.');
  let data;
  try{
    data=await request('shipments',body,token);
    if(!data.awb_number)throw Error('No AWB');
  }catch{
    db.prepare("UPDATE orders SET np_booking='check' WHERE id=?").run(o.id);
    throw Error('Booking not confirmed. Check NimbusPost for this order before retrying.');
  }
  const awb=String(data.awb_number),name=String(data.courier_name||'NimbusPost');
  const label=String(data.label||'').replace(/^http:\/\//i,'https://');
  db.prepare("UPDATE orders SET np_booking='booked', np_label=?, courier=?,tracking_no=?,tracking_url='' WHERE id=?").run(/^https:\/\//i.test(label)?label:'',name,awb,o.id);
  db.prepare("INSERT INTO order_events(order_id,status,note,visible,actor) SELECT id,status,?,1,'nimbuspost' FROM orders WHERE id=?").run('Pickup requested with '+name+' · AWB '+awb,o.id);
  return awb;
};
NP.recover=async(o,awb)=>{
  if(!['pending','check'].includes(o.np_booking)||!/^[-A-Za-z0-9]{4,50}$/.test(awb))throw Error('Check shipment and AWB.');
  const result=await request('shipments/track/'+encodeURIComponent(awb),null,await NP.login());
  const data=Array.isArray(result)?result[0]:result;
  if(!data||String(data.awb_number)!==awb||data.order_number!==o.ref)throw Error('Order reference and AWB could not be verified.');
  if(!db.prepare("UPDATE orders SET np_booking='booked',tracking_no=?,courier=?,tracking_url='' WHERE id=? AND np_booking IN ('pending','check') AND COALESCE(sr_shipment_id,'')=''").run(awb,String(data.courier_name||'NimbusPost'),o.id).changes)throw Error('Refresh the order and check the booking.');
};
NP.sync=async o=>{
  const awb=o.tracking_no;
  if(!awb||o.np_booking!=='booked')throw Error('NimbusPost AWB missing.');
  const result=await request('shipments/track/'+encodeURIComponent(awb),null,await NP.login());
  const data=Array.isArray(result)?result[0]:result;
  if(!data||String(data.awb_number)!==String(awb)||(data.order_number && data.order_number!==o.ref)||!data.status)throw Error('Tracking unavailable.');
  const state=String(data.status).trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ').slice(0,100);
  if(!state)throw Error('Empty tracking status.');
  const mapped=/^(delivered|dl)$/.test(state)?'delivered':/^(out for delivery|ofd)$/.test(state)?'out_for_delivery':/^(shipped|in transit|it|picked up|pickup done|dispatched)$/.test(state)?'shipped':null;
  const stages=['confirmed','processing','packed','shipped','out_for_delivery','delivered'];
  return db.transaction(()=>{
    const cur=db.prepare("SELECT * FROM orders WHERE id=? AND tracking_no=? AND np_booking='booked'").get(o.id,awb);
    if(!cur||!stages.slice(0,-1).includes(cur.status))return state;
    const index=stages.indexOf(cur.status);
    if((mapped&&stages.indexOf(mapped)<index)||(index>=3&&/^(booked|pending pickup|pickup pending|pp|manifested)$/.test(state))){
      db.prepare('UPDATE orders SET np_checked=? WHERE id=?').run(Date.now(),o.id);
      return cur.np_state||cur.status;
    }
    const message='NimbusPost · '+state;
    if(mapped&&stages.indexOf(mapped)>index){
      Shop.setStatus(o.id,mapped,message,'nimbuspost',1);
      require('./order-mail').queue(o.id,mapped);
    }else if(state!==cur.np_state){
      db.prepare("INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,1,'nimbuspost')").run(o.id,cur.status,message);
    }
    db.prepare('UPDATE orders SET np_state=?,np_checked=? WHERE id=?').run(state,Date.now(),o.id);
    return state;
  })();
};
let busy=false;
NP.poll=async()=>{
  if(busy||!NP.configured()||S('np_enabled')!=='1')return;
  busy=true;
  try{
    const orders=db.prepare("SELECT * FROM orders WHERE np_booking='booked' AND status IN ('confirmed','processing','packed','shipped','out_for_delivery') AND COALESCE(np_checked,0)<? ORDER BY COALESCE(np_checked,0) LIMIT 20").all(Date.now()-1200000);
    for(const o of orders)try{await NP.sync(o)}catch{db.prepare('UPDATE orders SET np_checked=? WHERE id=?').run(Date.now(),o.id);console.warn('NimbusPost sync failed for order',o.id)}
  }finally{busy=false}
};
