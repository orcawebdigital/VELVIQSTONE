const db=require('./db'),Shop=require('./shop'),crypto=require('node:crypto');
const labels={add:'Added to bag',change:'Quantity changed',remove:'Removed',later:'Saved for later',coupon:'Coupon applied',uncoupon:'Coupon removed',checkout:'Checkout opened',address:'Address completed',incomplete:'Details incomplete',order:'Order created'};
function visitor(req){return crypto.createHash('sha256').update(req.sessionID).digest('hex').slice(0,16)}
function record(req,action,detail='',t=null){
  try{
    if(req.user&&req.user.role!=='customer')return;
    const totals=t||Shop.totals(req.session.cart||[],req.session.coupon,req.user,req.user?.email);
    const items=totals.lines.map(l=>[l.name,l.variant].filter(Boolean).join(' · ')+' × '+l.qty);
    const uid=req.user?.id||null,v=visitor(req);
    if(action==='address' || action==='checkout'){
      const prev=db.prepare('SELECT action,amount FROM cart_activity WHERE visitor=? ORDER BY id DESC LIMIT 1').get(v);
      if(prev?.action===action && prev.amount===totals.total)return;
    }
    db.prepare('INSERT INTO cart_activity(visitor,user_id,action,detail,items,amount) VALUES(?,?,?,?,?,?)')
      .run(v,uid,action,String(detail).slice(0,240),items.join('\n').slice(0,3000),totals.total);
  }catch(e){console.error('Cart activity unavailable',e.code)}
}
function link(v,uid){
  try{
    db.prepare("UPDATE cart_activity SET user_id=? WHERE visitor=? AND user_id IS NULL AND created>=datetime('now','-30 days')").run(uid,v);
    db.prepare("UPDATE OR IGNORE store_alerts SET basket=?,user_id=? WHERE basket=? AND status='Waiting' AND email=(SELECT lower(email) FROM users WHERE id=?)").run('u'+uid,uid,'g'+v,uid);
    db.prepare("DELETE FROM store_alerts WHERE basket=? AND status='Waiting' AND email=(SELECT lower(email) FROM users WHERE id=?)").run('g'+v,uid);
  }catch(e){console.error('Activity association unavailable',e.code)}
}
function page(req,res){
  const q=String(req.query.q||'').trim().toLowerCase().slice(0,120);
  const action=Object.hasOwn(labels,req.query.action)?String(req.query.action):'';
  const page=Math.min(100000,Math.max(1,parseInt(req.query.page)||1));
  const conditions=["a.created>=datetime('now','-30 days')"],args=[];
  if(q){
    conditions.push(`(instr(lower(coalesce(u.name,'')||' '||coalesce(u.email,'')||' '||a.items||' '||a.detail||' '||a.visitor),?)>0 OR '#'||a.user_id=?)`);
    args.push(q,q);
  }
  if(action){conditions.push('a.action=?');args.push(action)}
  const rows=db.prepare(`SELECT a.*,u.name,u.email FROM cart_activity a LEFT JOIN users u ON u.id=a.user_id
    WHERE ${conditions.join(' AND ')} ORDER BY a.id DESC LIMIT 51 OFFSET ?`).all(...args,(page-1)*50);
  res.set('Cache-Control','private, no-store').admin('cart-activity',{title:'Cart activity',rows,labels,q,action,page});
}
module.exports={page,record,visitor,link};