'use strict';
const S=require('./settings'), db=require('./db'), Shop=require('./shop');
const NP=module.exports={};

const api='https://api-v2.nimbuspost.com/v2/';
const key=()=>String(process.env.NIMBUSPOST_API_KEY||'').trim();
const secret=()=>String(process.env.NIMBUSPOST_API_SECRET||'').trim();
NP.mode=()=>'Partner API v2';
NP.configured=()=>Boolean(key()&&secret());
NP.fetch=(...args)=>fetch(...args);
async function request(path,data){
  if(!NP.configured())throw Error('Set NIMBUSPOST_API_KEY and NIMBUSPOST_API_SECRET in Hostinger.');
  if(!key().startsWith('npk_'))throw Error('NimbusPost: deployed API key ID does not start with npk_. Check the active Hostinger deployment.');
  if([key(),secret()].some(v=>/[\s*]/.test(v)||/^["']|["']$/.test(v)))throw Error('NimbusPost: check deployed credentials for masking, quotes or spaces.');
  if(key()===secret()||secret()===process.env.NIMBUSPOST_WEBHOOK_SECRET)throw Error('NimbusPost: use separate API key, API secret and webhook secret.');
  const response=await NP.fetch(api+path,{method:data?'POST':'GET',redirect:'error',
    headers:{'Content-Type':'application/json','x-api-key':key(),'x-api-secret':secret()},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(18000)});
  const j=await response.json().catch(()=>null);
  if(!response.ok||j?.success!==true||j.data==null){
    const reasons=new Map([
      ['UNAUTHORIZED','NimbusPost could not authenticate this deployment. Ask support to verify the key status and source IP.'],
      ['API_KEY_PRODUCT_MISMATCH','NimbusPost requires a B2C key for this endpoint.'],
      ['FORBIDDEN','Ask NimbusPost support to verify access for this key.'],
      ['RATE_LIMITED','Wait before testing again.']
    ]);
    const code=j?.error?.code||j?.error?.title;
    const id=j?.meta?.requestId;
    const ref=typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)&&![key(),secret(),process.env.NIMBUSPOST_WEBHOOK_SECRET].includes(id)?' Request ID: '+id:'';
    const msg=reasons.has(code)?code+' - '+reasons.get(code):j?.error?'Unrecognized API error. Contact NimbusPost support.':'No API error details returned. Check access with support.';
    throw Error('NimbusPost v2 HTTP '+response.status+' '+msg+ref);
  }
  return j;
}
async function warehouse(){
  const name=String(S('np_warehouse')||'').trim();
  if(!name)throw Error('Set the exact NimbusPost warehouse name or ID.');
  let cursor='',found=[];
  for(let i=0;i<20;i++){
    const j=await request('warehouses'+(cursor?'?cursor='+encodeURIComponent(cursor):''));
    for(const w of j.data){
      if(w.warehouse_id===name)return w.warehouse_id;
      if(w.name===name&&w.warehouse_id)found.push(w);
    }
    cursor=j.meta?.pagination?.next_cursor;
    if(!cursor)break;
  }
  if(cursor||found.length!==1)throw Error('Enter the exact warehouse ID in Warehouse name.');
  const w=found[0];
  if(w.address?.pincode&&String(w.address.pincode)!==String(S('np_pin')))throw Error('Warehouse PIN differs from pickup settings.');
  return w.warehouse_id;
}
NP.payload=(o,courier)=>{
  const a=JSON.parse(o.address),phone=String(o.phone||'').replace(/\D/g,'').slice(-10);
  if(!/^[1-9]\d{5}$/.test(S('np_pin'))||!S('np_warehouse'))throw Error('Set pickup PIN and warehouse first.');
  if(!/^[1-9]\d{5}$/.test(a.pincode)||phone.length!==10)throw Error('Check the delivery PIN and phone.');
  const [grams,length,width,height]=['weight','length','width','height'].map(k=>Number(S('np_'+k)));
  if(![grams,length,width,height].every(x=>Number.isFinite(x)&&x>0)||grams>32000)throw Error('Check parcel size and weight.');
  if(!courier||!/^[-A-Za-z0-9#]{1,50}$/.test(o.ref))throw Error('Check courier and order number.');
  const cod=o.payment_status==='unpaid'&&o.payment_method==='cod';
  if(!cod&&o.payment_status!=='paid')throw Error('Confirm payment first. Only COD orders can ship unpaid.');
  return {order_number:o.ref,order_type:'b2c',payment_mode:cod?'cod':'prepaid',order_amount:o.total/100,
    ...(cod?{order_collectable_amount:o.total/100}:{}),courier_id:String(courier),
    org_charges:{shipping_charges:o.shipping/100,discount_amount:(o.discount||0)/100},
    package:{weight:grams/1000,length,width,height},
    shipping_address:{name:o.name,address:a.line1,address_opt:[a.line2,a.landmark].filter(Boolean).join(', '),
      city:a.city,state:a.state,country:'India',pincode:Number(a.pincode),phone:Number(phone),email:o.email||undefined},
    items:JSON.parse(o.items).map(i=>({name:i.name,qty:Number(i.qty),price:i.unit/100,sku:String(i.sku||i.pid)}))};
};
NP.couriers=async o=>{
  let query='';
  if(o){
    const body=NP.payload(o,'preview');
    query='?'+new URLSearchParams({pickup_pincode:S('np_pin'),delivery_pincode:body.shipping_address.pincode,payment_mode:body.payment_mode});
  }
  const list=(await request('couriers'+query)).data.items;
  if(!Array.isArray(list))throw Error('Courier list unavailable.');
  return list.filter(c=>c.id&&c.name&&c.enabled!==false&&Number(c.active)!==0&&(!o||Number(c.serviceable)===1))
    .map(c=>({id:String(c.id),name:String(c.displayName||c.name)}));
};
async function track(awb){
  const {data}=await request('tracking/'+encodeURIComponent(awb));
  if(!data.orderNumber||((data.awb||data.awb_number)&&String(data.awb||data.awb_number)!==String(awb)))throw Error('Order not verified.');
  return {awb_number:awb,order_number:data.orderNumber,status:data.latest?.shipStatus||data.latest?.statusCode||data.orderStatus,courier_name:data.courierName};
}
NP.book=async(o,id)=>{
  const body=NP.payload(o,id);
  if(!(await NP.couriers(o)).some(c=>c.id===String(id)))throw Error('Select an available courier for this route.');
  body.warehouse_id=await warehouse();
  if(!db.prepare("UPDATE orders SET np_booking='pending' WHERE id=? AND status=? AND payment_status=? AND COALESCE(np_booking,'')='' AND COALESCE(sr_shipment_id,'')='' AND COALESCE(tracking_no,'')=''").run(o.id,o.status,o.payment_status).changes)throw Error('Already booked, changed or in progress. Refresh the order.');
  let data;
  try{
    data=(await request('shipments',body)).data.booking;
    if(!data?.awb)throw Error('No AWB');
  }catch{
    db.prepare("UPDATE orders SET np_booking='check' WHERE id=?").run(o.id);
    throw Error('Booking not confirmed. Check NimbusPost for this order before retrying.');
  }
  const awb=String(data.awb),name=String(data.courier_name||'NimbusPost');
  const label=String(data.label_url||'').replace(/^http:\/\//i,'https://');
  db.prepare("UPDATE orders SET np_booking='booked', np_label=?, courier=?,tracking_no=?,tracking_url='' WHERE id=?").run(/^https:\/\//i.test(label)?label:'',name,awb,o.id);
  db.prepare("INSERT INTO order_events(order_id,status,note,visible,actor) SELECT id,status,?,1,'nimbuspost' FROM orders WHERE id=?").run('Shipment booked with '+name+' · AWB '+awb,o.id);
  return awb;
};
NP.recover=async(o,awb)=>{
  if(!['pending','check'].includes(o.np_booking)||!/^[-A-Za-z0-9]{4,50}$/.test(awb))throw Error('Check shipment and AWB.');
  const result=await track(awb);
  const data=Array.isArray(result)?result[0]:result;
  if(!data||String(data.awb_number)!==awb||data.order_number!==o.ref)throw Error('Order reference and AWB could not be verified.');
  if(!db.prepare("UPDATE orders SET np_booking='booked',tracking_no=?,courier=?,tracking_url='' WHERE id=? AND np_booking IN ('pending','check') AND COALESCE(sr_shipment_id,'')=''").run(awb,String(data.courier_name||'NimbusPost'),o.id).changes)throw Error('Refresh the order and check the booking.');
};
NP.sync=async o=>{
  const awb=o.tracking_no;
  if(!awb||o.np_booking!=='booked')throw Error('NimbusPost AWB missing.');
  const result=await track(awb);
  const data=Array.isArray(result)?result[0]:result;
  if(!data||String(data.awb_number)!==String(awb)||(data.order_number && data.order_number!==o.ref)||!data.status)throw Error('Tracking unavailable.');
  const state=String(data.status).trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ').slice(0,100);
  if(!state)throw Error('Empty tracking status.');
  const mapped=/^(delivered|dl)$/.test(state)?'delivered':/^(out for delivery|ofd)$/.test(state)?'out_for_delivery':/^(shipped|in transit|it|pu|picked|picked up|pickup done|dispatched)$/.test(state)?'shipped':null;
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

NP.testWebhook=async url=>{
  if(S('np_enabled')!=='1'||!url)throw Error('Enable NimbusPost and configure the webhook secret first.');
  let cursor='',match;
  for(let i=0;i<10;i++){
    const page=await request('webhooks?limit=50'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    if(!Array.isArray(page.data))throw Error('Webhook list unavailable.');
    match=page.data.find(w=>w.url===url&&w.status==='active'&&w.product==='b2c'&&w.payloadFormat==='v2'&&w.events?.includes('tracking.updated'));
    cursor=page.meta?.pagination?.next_cursor;
    if(match||!cursor)break;
  }
  if(!match||!/^[a-f0-9]{24}$/i.test(match.id))throw Error('No matching active B2C webhook. Check the exact private URL, New format and tracking.updated in NimbusPost.');
  const result=(await request('webhooks/'+match.id+'/test',{})).data;
  const code=Number(result.status);
  if(result.delivered!==true||code!==200)throw Error('Webhook test failed. '+(code===403?'Check the secret and private URL.':code===503?'Check NimbusPost is enabled.':Number.isInteger(code)&&code>0?'Endpoint HTTP '+code:'No confirmed response. Check the URL and retry.'));
  return code;
};
