// Pricing, cart, coupons and stock logic. Every total is computed on the server from database prices.
const db = require('./db'), S = require('./settings'), U = require('./util');
const orderMail = require('./order-mail');
const Shop = {};
Shop.images = pid => db.prepare('SELECT * FROM product_images WHERE product_id=? ORDER BY sort,id').all(pid);
Shop.decorate = rows => {
  if (!rows.length) return rows;
  const ids = rows.map(r => r.id);
  const imgs = db.prepare(`SELECT * FROM product_images WHERE product_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort,id`).all(...ids);
  const rv = db.prepare(`SELECT product_id, COUNT(*) n, AVG(rating) a FROM reviews WHERE status='approved' AND product_id IN (${ids.map(() => '?').join(',')}) GROUP BY product_id`).all(...ids);
  const vs = db.prepare(`SELECT product_id, COUNT(*) n FROM variants WHERE active=1 AND product_id IN (${ids.map(() => '?').join(',')}) GROUP BY product_id`).all(...ids);
  for (const r of rows) {
    const im = imgs.filter(i => i.product_id === r.id); r.images = im; r.img = im[0]?.url; r.img2 = im[1]?.url; r.alt = im[0]?.alt || r.name;
    const x = rv.find(v => v.product_id === r.id); r.rating = x ? Math.round(x.a * 10) / 10 : 0; r.reviews = x ? x.n : 0;
    r.pct = U.pct(r.mrp, r.price); r.hasVariants = !!vs.find(v => v.product_id === r.id);
    r.soldOut = r.track_stock && r.stock <= 0 && !r.hasVariants; r.lowStock = r.track_stock && r.stock > 0 && r.stock <= r.low_stock;
  }
  return rows;
};
Shop.live = "p.status='active' AND (p.publish_at IS NULL OR p.publish_at='' OR p.publish_at<=datetime('now'))";
Shop.cartLines = items => {
  const lines = [];
  for (const it of items || []) {
    const p = db.prepare(`SELECT p.*, c.name cat_name, c.id cid FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=? AND ${Shop.live}`).get(it.pid);
    if (!p) continue;
    const v = it.vid ? db.prepare('SELECT * FROM variants WHERE id=? AND product_id=? AND active=1').get(it.vid, p.id) : null;
    const unit = v && v.price ? v.price : p.price, mrp = v && v.mrp ? v.mrp : p.mrp;
    const stock = v ? v.stock : p.stock; const track = !!p.track_stock;
    const qty = Math.max(1, Math.min(10, parseInt(it.qty) || 1));
    const im = db.prepare('SELECT url FROM product_images WHERE product_id=? ORDER BY sort,id LIMIT 1').get(p.id);
    lines.push({ pid: p.id, vid: v?.id || null, name: p.name, slug: p.slug, sku: v?.sku || p.sku, variant: v?.label || '', unit, mrp, qty, img: im?.url, category_id: p.cid, category: p.cat_name, stock, track, ok: !track || stock >= qty, total: unit * qty });
  }
  return lines;
};
Shop.shipping = (subtotal, freeCoupon) => {
  const flat = U.toPaise(S('shipping_flat')), min = U.toPaise(S('free_ship_min'));
  if (!lines0(subtotal)) return 0; if (freeCoupon) return 0; if (min > 0 && subtotal >= min) return 0; return flat;
};
const lines0 = s => s > 0;
// Share the same validation with manual entry, automatic discounts and order creation.
Shop.wallet = (lines,user) => {
  const uid=user?.role==='customer'?user.id:0;
  const codes=db.prepare(`SELECT code FROM coupons WHERE active=1 AND audience!='manual' AND
    (audience='public' OR (? > 0 AND (audience='event' OR id IN
      (SELECT coupon_id FROM coupon_recipients WHERE user_id=?))))
    ORDER BY audience='public',id DESC`).all(uid,uid);
  const offers=[];
  for(const {code} of codes){
    const {coupon:c,discount,free,error}=Shop.couponCheck(code,lines,user,user?.email);
    if(error || (lines!==null && !free && !discount)) continue;
    const label=free?'Free shipping':c.type==='percent'?c.value+'% off':U.rupees(c.value*100)+' off';
    offers.push({code,label,min:c.min_order,first:c.first_order,category:c.category_id?db.prepare("SELECT name FROM categories WHERE id=?").get(c.category_id)?.name:"",description:c.description,discount,kind:
      ({welcome:'Welcome',personal:'Just for you',event:'Event'})[c.audience]||'',
      ends:c.ends_at?new Date(c.ends_at.replace(' ','T')+'Z').toLocaleString('en-IN',
        {timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}):''});
  }
  return offers;
};
Shop.couponCheck = (code, lines, user, email, previewGrant=false) => {
  code = String(code || '').toUpperCase().replace(/\s+/g,''); if (!code) return { error: 'Enter a coupon code' };
  const c = db.prepare('SELECT * FROM coupons WHERE code=?').get(code); if (!c) return { error: 'This coupon is not valid' };
  if(!['public','manual'].includes(c.audience)){
    const customer=user?.role==='customer' && user.id;
    if(!customer || (!(previewGrant && lines===null && c.audience==='personal') && c.audience!=='event' && !db.prepare(
        'SELECT 1 FROM coupon_recipients WHERE coupon_id=? AND user_id=?'
      ).get(c.id,user.id))) return {error:'This coupon is not valid'};
  }
  if(!require('./coupon-controls').allowed(c,user,email))return {error:'This offer is unavailable'};
  if(!c.active)return {error:'This coupon is inactive'};
  if(!['freeship','percent','fixed'].includes(c.type)||(c.type!=='freeship'&&!(c.value>0))||(c.type==='percent'&&c.value>100))return {error:'This offer is unavailable'};
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
  if (c.starts_at && c.starts_at.replace('T', ' ').slice(0,16) > now) return { error: 'This coupon is not active yet' };
  if (c.ends_at && c.ends_at.replace('T', ' ').slice(0,16) < now) return { error: 'This coupon has expired' };
  if (c.usage_limit && c.used >= c.usage_limit) return { error: 'This coupon has reached its usage limit' };
  if (c.first_order) { const prev = db.prepare("SELECT 1 FROM orders WHERE (user_id=? OR email=?) AND status NOT IN ('cancelled','pending_payment') LIMIT 1").get(user?.id || 0, email || ''); if (prev) return { error: 'This coupon is only for first orders' }; }
  if(c.audience==='welcome'){
    if(db.prepare('SELECT 1 FROM coupon_usage WHERE coupon_id=? AND user_id=?').get(c.id,user.id))
      return {error:'You have already used your welcome coupon'};
  } else if (c.per_user) { const n = db.prepare('SELECT COUNT(*) n FROM coupon_usage WHERE coupon_id=? AND (user_id=? OR email=?)').get(c.id, user?.id || 0, email || '___').n; if (n >= c.per_user) return { error: 'You have already used this coupon' }; }
  if(lines===null) return {coupon:c,free:c.type==='freeship'};
  const elig = lines.filter(l => !c.category_id || l.category_id === c.category_id);
  const base = elig.reduce((a, l) => a + l.total, 0), sub = lines.reduce((a, l) => a + l.total, 0);
  if (!elig.length) return { error: 'This coupon does not apply to the items in your bag' };
  if (c.min_order && sub < c.min_order) return { error: `Add items worth ${U.rupees(c.min_order - sub)} more to use this coupon` };
  let discount = 0, free = false;
  if (c.type === 'percent') discount = Math.floor(base * c.value / 100); else if (c.type === 'fixed') discount = Math.min(base, Math.round(c.value * 100)); else if (c.type === 'freeship') free = true;
  if (c.max_discount && discount > c.max_discount) discount = c.max_discount;
  return { coupon: c, discount, free };
};
Shop.totals = (items, code, user, email) => {
  const lines = Shop.cartLines(items); const subtotal = lines.reduce((a, l) => a + l.total, 0);
  let discount = 0, free = false, coupon = null, couponError = null;
  if (code) { const r = Shop.couponCheck(code, lines, user, email); if (r.error) couponError = r.error; else { discount = r.discount; free = r.free; coupon = r.coupon; } }
  else if(code!==false) { const auto = db.prepare("SELECT code FROM coupons WHERE automatic=1 AND active=1 AND audience!='manual'").all(); for (const a of auto) { const r = Shop.couponCheck(a.code, lines, user, email); if (!r.error && r.discount + (r.free ? Shop.shipping(subtotal,false) : 0) > discount + (free ? Shop.shipping(subtotal,false) : 0)) { discount = r.discount; free = r.free; coupon = r.coupon; } } }
  const shipping = Shop.shipping(subtotal, free);
  const mrpTotal = lines.reduce((a, l) => a + (l.mrp || l.unit) * l.qty, 0);
  const total = Math.max(0, subtotal - discount + shipping);
  const tax = S('gst_enabled') === '1' ? Math.round(total - total / 1.03) : 0;
  return { lines, subtotal, discount, shipping, total, tax, coupon, couponError, savings: mrpTotal - subtotal + discount, freeLeft: shipping ? Math.max(0, U.toPaise(S('free_ship_min')) - subtotal) : 0, count: lines.reduce((a, l) => a + l.qty, 0), ok: lines.length > 0 && lines.every(l => l.ok) };
};
Shop.move = (pid, vid, delta, reason, ref) => {
  db.prepare('UPDATE products SET stock=stock+? WHERE id=? AND track_stock=1').run(delta, pid);
  if (vid) db.prepare('UPDATE variants SET stock=stock+? WHERE id=?').run(delta, vid);
  db.prepare('INSERT INTO inventory_moves(product_id,variant_id,delta,reason,ref) VALUES(?,?,?,?,?)').run(pid, vid || null, delta, reason, ref || '');
};
// Atomic order creation: re-validates stock + prices and reserves stock inside a transaction
Shop.createOrder = db.transaction((cart, couponCode, user, f, method) => {
  const t = Shop.totals(cart, couponCode, user, f.email);
  if (t.couponError) throw new Error(t.couponError);
  if (f.reviewTotal!=null && (String(t.total)!==String(f.reviewTotal)||String(t.coupon?.code||'')!==String(f.reviewCoupon||''))) throw new Error('Your coupon or total changed. Review the updated order before placing it.');
  if (!t.lines.length) throw new Error('Your bag is empty');
  for (const l of t.lines) if (!l.ok) throw new Error(`${l.name} is out of stock or has fewer pieces than requested`);
  const ref = U.ref(S('order_prefix') || 'VS');
  const status = method === 'razorpay' ? 'pending_payment' : 'pending_confirmation';
  const items = JSON.stringify(t.lines.map(l => ({ pid: l.pid, vid: l.vid, name: l.name, sku: l.sku, variant: l.variant, qty: l.qty, unit: l.unit, mrp: l.mrp, img: l.img })));
  const info = db.prepare(`INSERT INTO orders(ref,user_id,name,email,phone,alt_phone,address,items,subtotal,discount,shipping,tax,total,coupon,channel,payment_method,status,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(ref, user?.id || null, f.name, f.email, f.phone, f.alt_phone || '', JSON.stringify(f.address), items, t.subtotal, t.discount, t.shipping, t.tax, t.total, t.coupon?.code || '', method === 'whatsapp' ? 'whatsapp' : 'web', method, status, f.notes || '');
  const oid = info.lastInsertRowid;
  db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(oid, status, method === 'whatsapp' ? 'Order saved. Awaiting WhatsApp confirmation from VELVIQSTONE.' : method === 'cod' ? 'Cash on Delivery order placed.' : 'Order created. Awaiting payment.', 1, 'customer');
  for (const l of t.lines) Shop.move(l.pid, l.vid, -l.qty, 'order', ref);
  if (t.coupon) { db.prepare('UPDATE coupons SET used=used+1 WHERE id=?').run(t.coupon.id); db.prepare('INSERT INTO coupon_usage(coupon_id,order_id,user_id,email) VALUES(?,?,?,?)').run(t.coupon.id, oid, user?.id || null, f.email); }
  orderMail.queue(oid,'placed');
  return { id: oid, ref, total: t.total };
});
Shop.releaseStock = db.transaction(oid => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(oid); if (!o || o.stock_released) return;
  for (const it of JSON.parse(o.items)) Shop.move(it.pid, it.vid, it.qty, 'released', o.ref);
  db.prepare('UPDATE orders SET stock_released=1 WHERE id=?').run(oid);
});
Shop.setStatus = (oid, status, note, actor, visible = 1) => {
  db.prepare("UPDATE orders SET status=?, updated_at=datetime('now'), delivered_at=CASE WHEN ?='delivered' THEN datetime('now') ELSE delivered_at END WHERE id=?").run(status, status, oid);
  db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(oid, status, note || '', visible, actor || 'system');
  if (status === 'cancelled') Shop.releaseStock(oid);
};
Shop.expireUnpaid = () => {
  const mins = parseInt(S('reservation_minutes')) || 30;
  const rows = db.prepare("SELECT id FROM orders WHERE status='pending_payment' AND payment_status='unpaid' AND created_at < datetime('now', ?)").all(`-${mins} minutes`);
  for (const r of rows) Shop.setStatus(r.id, 'cancelled', 'Payment not completed in time. Stock released.', 'system');
};
Shop.markPaid = db.transaction((oid, paymentId, note) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(oid); if (!o || o.payment_status === 'paid') return false;
  db.prepare("UPDATE orders SET payment_status='paid', rzp_payment_id=?, updated_at=datetime('now') WHERE id=?").run(paymentId || o.rzp_payment_id, oid);
  if (o.status === 'cancelled' && o.stock_released) { // late payment after expiry: re-reserve if possible
    for (const it of JSON.parse(o.items)) Shop.move(it.pid, it.vid, -it.qty, 'order-restored', o.ref);
    db.prepare('UPDATE orders SET stock_released=0 WHERE id=?').run(oid);
  }
  if(o.payment_method==='razorpay')orderMail.queue(oid,'paid');
  Shop.setStatus(oid, 'confirmed', note || 'Payment verified. Order confirmed.', 'razorpay');
  for (const it of JSON.parse(o.items)) db.prepare('UPDATE products SET sold=sold+? WHERE id=?').run(it.qty, it.pid);
  return true;
});
Shop.waMessage = o => {
  const items = JSON.parse(o.items).map(i => `${i.name}\nSKU: ${i.sku}${i.variant ? '\nVariant: ' + i.variant : ''}\nQuantity: ${i.qty}\nPrice: ₹${(i.unit / 100).toLocaleString('en-IN')}`).join('\n\n');
  const a = JSON.parse(o.address); const addr = [a.line1, a.line2, a.landmark, `${a.city}, ${a.state} - ${a.pincode}`, a.country || 'India'].filter(Boolean).join(', ');
  const pay = { whatsapp: 'Pay after WhatsApp confirmation', cod: 'Cash on Delivery', razorpay: 'Online payment' }[o.payment_method] || o.payment_method;
  const m = { ref: o.ref, name: o.name, phone: o.phone, items, subtotal: (o.subtotal / 100).toLocaleString('en-IN'), discount: (o.discount / 100).toLocaleString('en-IN'), shipping: (o.shipping / 100).toLocaleString('en-IN'), total: (o.total / 100).toLocaleString('en-IN'), address: addr, payment: pay };
  return S('wa_order_msg').replace(/\{(\w+)\}/g, (_, k) => m[k] ?? '');
};
module.exports = Shop;
