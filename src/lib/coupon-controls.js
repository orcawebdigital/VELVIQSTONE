const db=require('./db'), U=require('./util');
const scopes={all:'All coupons',public:'Public',manual:'Manual · Reels & ads',welcome:'Welcome',event:'Events',personal:'Personal & order filters'};
function enabled(scope){
  return !db.prepare("SELECT 1 FROM coupon_switches WHERE scope IN ('all',?) AND enabled=0").get(scope);
}
function allowed(c,user,email){
  if(!enabled(c.audience))return false;
  const uid=user?.id || (email && c.audience==='public' ?
    db.prepare('SELECT id FROM users WHERE email=?').get(String(email).trim())?.id : null);
  return !uid || !db.prepare('SELECT 1 FROM coupon_exceptions WHERE user_id=? AND coupon_id=?').get(uid,c.id);
}
function customer(id){
  return db.prepare("SELECT id,name,email FROM users WHERE role='customer' AND id=?").get(id);
}
function list(uid){
  return db.prepare(`SELECT c.*,x.state,
      (r.user_id IS NOT NULL OR c.audience IN ('event','public')) AS assigned,
      (SELECT COUNT(*) FROM coupon_usage h WHERE h.user_id=? AND h.coupon_id=c.id) AS uses
    FROM coupons c LEFT JOIN coupon_recipients r ON r.coupon_id=c.id AND r.user_id=?
    LEFT JOIN coupon_exceptions x ON x.coupon_id=c.id AND x.user_id=?
    ORDER BY assigned DESC, c.active DESC,c.code`).all(uid,uid,uid);
}
function actions(c){
  if(!c.assigned)return c.audience==='personal'?['Assign']:[];
  if(c.state==='revoked')return ['Restore'];
  if(c.state==='disabled')return ['Enable','Revoke'];
  return ['Disable','Revoke'];
}
const update=db.transaction((uid,cid,action)=>{
  const c=list(uid).find(row=>row.id===cid);
  if(!c || !actions(c).includes(action))return false;
  if(action==='Assign'){
    db.prepare('INSERT INTO coupon_recipients(coupon_id,user_id) VALUES(?,?)').run(cid,uid);
    db.prepare('DELETE FROM coupon_exceptions WHERE user_id=? AND coupon_id=?').run(uid,cid);
    return true;
  }
  if(action==='Revoke'||action==='Disable'){
    db.prepare('INSERT OR REPLACE INTO coupon_exceptions(user_id,coupon_id,state) VALUES(?,?,?)')
      .run(uid,cid,action==='Revoke'?'revoked':'disabled');
  }else db.prepare('DELETE FROM coupon_exceptions WHERE user_id=? AND coupon_id=?').run(uid,cid);
  db.prepare('INSERT INTO coupon_events(user_id,code,action) VALUES(?,?,?)')
    .run(uid,c.code,action+'d');
  return true;
});
function mount(router,guard,back){
  router.get('/coupon-controls',guard('marketing'),(req,res)=>{
    const switches=Object.fromEntries(db.prepare('SELECT * FROM coupon_switches').all().map(r=>[r.scope,r.enabled]));
    res.admin('coupon-controls',{title:'Coupon master switches',scopes,switches});
  });
  router.post('/coupon-controls',guard('marketing'),(req,res)=>{
    const {scope,enabled}=req.body;
    if(typeof scope!=='string'||!Object.hasOwn(scopes,scope)||!['0','1'].includes(enabled))return res.sendStatus(400);
    db.prepare('INSERT OR REPLACE INTO coupon_switches(scope,enabled) VALUES(?,?)').run(scope,Number(enabled));
    U.log(req,'coupon.switch',scope+' '+enabled);
    back(req,res,'ok','Switch updated.','/admin/coupon-controls');
  });
  const route='/customers/:id/coupons',permissions=[guard('customers'),guard('marketing')];
  router.get(route,...permissions,(req,res)=>{
    const u=customer(req.params.id);
    if(!u)return res.sendStatus(404);
    const rows=list(u.id).filter(c=>c.assigned||c.audience==='personal').map(c=>({
      ...c,actions:actions(c),paused:!enabled(c.audience),
      expired:c.ends_at && c.ends_at.replace('T',' ').slice(0,16)<new Date().toISOString().slice(0,16).replace('T',' ')
    }));
    const page=Math.max(1,Math.min(100000,parseInt(req.query.page)||1));
    const events=db.prepare(`SELECT code,action,created_at FROM coupon_events WHERE user_id=?
      UNION ALL SELECT coupon AS code,'Used · '||ref AS action,created_at FROM orders WHERE user_id=? AND coupon!=''
      ORDER BY created_at DESC LIMIT 51 OFFSET ?`).all(u.id,u.id,(page-1)*50);
    const messages=db.prepare('SELECT m.*,c.code FROM customer_mail m LEFT JOIN coupons c ON c.id=m.coupon_id WHERE m.user_id=? ORDER BY m.id DESC LIMIT 12').all(u.id);
    res.set('Cache-Control','private, no-store').admin('customer-coupons',{messages,title:'Customer coupons',rows,u,events,page,scopes});
  });
  router.post(route,...permissions,(req,res)=>{
    const u=customer(req.params.id);
    if(!u)return res.sendStatus(404);
    const action=req.body.action,cid=Number(req.body.coupon_id);
    if(action==='Email'){
      const ok=Number.isSafeInteger(cid)&&require('./customer-mail').resend(u.id,cid);
      if(ok)U.log(req,'coupon.email','customer #'+u.id+' coupon #'+cid);
      return back(req,res,ok?'ok':'err',ok?'Email queued. Refresh Recent emails shortly.':'Check eligibility or wait one minute before sending again.','/admin/customers/'+u.id+'/coupons');
    }
    const ok=update(u.id,cid,action);
    if(ok)U.log(req,'coupon.'+action,'customer #'+u.id+' coupon #'+cid);
    back(req,res,ok?'ok':'err',ok?'Coupon access updated.':'Check the current coupon status.','/admin/customers/'+u.id+'/coupons');
  });
}
module.exports={allowed,mount};
