const {router,guard,A,back}=require('./admin');
const NP=require('../lib/nimbus'),db=require('../lib/db'),S=require('../lib/settings');
const timer=setInterval(()=>NP.poll().catch(()=>console.warn('NimbusPost sync unavailable')),300000);
timer.unref();
router.post('/nimbus/test',guard('settings'),A(async(req,res)=>{
  try{const list=await NP.couriers();
    if(!list.length)throw Error('No enabled couriers returned. Check account permissions.');
    back(req,res,'ok','Courier list verified ('+list.length+'). Booking and tracking need a real shipment.');}
  catch(e){back(req,res,'err',e.message)}
}));
router.post('/orders/:id/nimbus/:action',guard('orders'),A(async(req,res)=>{
  const o=db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if(!o||req.query.__pv||res.locals.pv)return res.sendStatus(400);
  try{
    const act=req.params.action;
    if(act==='sync')return back(req,res,'ok','NimbusPost · '+await NP.sync(o));
    if(act==='recover'){
      await NP.recover(o,String(req.body.awb||'').trim());
      return back(req,res,'ok','NimbusPost tracking linked.');
    }
    if(act==='release'&&req.body.checked==='1'){
      db.prepare("UPDATE orders SET np_booking='' WHERE id=? AND np_booking IN ('pending','check') AND COALESCE(tracking_no,'')=''").run(o.id);
      return back(req,res,'ok','Booking unlocked.');
    }
    if(S('np_enabled')!=='1'||!['confirmed','processing','packed'].includes(o.status)||o.tracking_no||o.sr_shipment_id||o.np_booking)throw Error('Enable NimbusPost and confirm an unshipped order first.');
    if(act==='choose'){
      const couriers=await NP.couriers(o);if(!couriers.length)throw Error('No enabled courier serves this route.');
      NP.payload(o,'1');
      return res.admin('nimbus',{title:'Book with NimbusPost',o,couriers});
    }
    if(act!=='book'||req.body.confirm!=='1')return res.sendStatus(400);
    const awb=await NP.book(o,String(req.body.courier));
    back(req,res,'ok','NimbusPost booked · AWB '+awb,'/admin/orders/'+o.id);
  }catch(e){back(req,res,'err',e.message,'/admin/orders/'+o.id)}
}));

router.post('/nimbus/test-webhook',guard('settings'),A(async(req,res)=>{
  if(req.query.__pv||res.locals.pv)return res.sendStatus(400);
  try{
    await NP.testWebhook(require('./nimbus-hook').url());
    back(req,res,'ok','NimbusPost test delivered (HTTP 200). Check Last signed test below. No shipment was booked.','/admin/integrations');
  }catch(e){back(req,res,'err',e.message,'/admin/integrations')}
}));

router.post('/nimbus/set-enabled',guard('settings'),(req,res)=>{
  if(req.query.__pv||res.locals.pv||!['1','0'].includes(req.body.enabled))return res.sendStatus(400);
  const target='/admin/integrations',value=req.body.enabled;
  if(value==='1'&&!NP.configured())return back(req,res,'err','Configure both NimbusPost API credentials first.',target);
  try{
    S.set('np_enabled',value);
    if(S('np_enabled')!==value)throw Error('save');
  }catch{
    return back(req,res,'err','Could not save NimbusPost status. Check database write access.',target);
  }
  return back(req,res,'ok',value==='1'?'NimbusPost enabled. Verify pickup details before booking.':'NimbusPost disabled.',target);
});
