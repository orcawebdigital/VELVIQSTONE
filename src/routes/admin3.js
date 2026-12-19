// Website Editor extras: live side-by-side preview, admin-wide search (Ctrl+K) and the Website Editor hub.
const { router, can, A, nav, guard, back } = require('./admin');
const SR = require('../lib/shiprocket'), Shop = require('../lib/shop');
const { RES, GROUPS, gperm } = require('./admin2');
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), Preview = require('./../lib/preview');
const { istToUtc } = require('./admin');

// ---------- live preview ----------
function fieldValue(type, k, b) {
  if (type === 'checkbox') return b[k] ? 1 : 0;
  if (type === 'number') return parseFloat(b[k]) || 0;
  if (type === 'rupees') return U.toPaise(b[k]);
  if (type === 'datetime') return istToUtc(b[k]);
  if (type === 'html') return U.clean(b[k]);
  return String(b[k] ?? '').trim();
}
router.post('/preview/draft', A(async (req, res) => {
  const b = req.body || {}, kind = b._pv_kind, key = String(b._pv_key || ''), uid = req.user.id;
  if (kind === 'settings') {
    const g = GROUPS[key]; if (!g || !can(req.user, gperm(key))) return res.status(404).json({ error: 'No preview' });
    const o = {}; for (const [k, , type] of g[1]) o[k] = type === 'checkbox' ? (b[k] ? '1' : '0') : String(b[k] ?? '').trim();
    const tok = Preview.put(uid, { key: 's:' + key, db: null, settings: o });
    return res.json({ ok: true, url: '/?__pv=' + tok });
  }
  if (kind === 'res') {
    const c = RES[key]; if (!c || !can(req.user, c.perm)) return res.status(404).json({ error: 'No preview' });
    if (!['home_sections', 'pages', 'blog_posts', 'categories', 'collections'].includes(c.table)) return res.json({ ok: false });
    const id = parseInt(b._pv_id) || 0; const data = {};
    for (const [k, , type] of c.fields()) data[k] = type === 'image' ? String(b[k] ?? '').trim() : fieldValue(type, k, b);
    if (c.table === 'home_sections') { data.visible = 1; try { JSON.parse(data.extra || '{}'); } catch (e) { data.extra = '{}'; } data.extra = data.extra || '{}'; }
    if (c.table === 'pages') data.status = 'published';
    if (c.table === 'blog_posts') { data.status = 'published'; data.published_at = new Date(Date.now() - 60000).toISOString().slice(0, 19).replace('T', ' '); }
    if (c.table === 'categories' || c.table === 'collections') data.active = 1;
    const clone = db.raw.previewCopy();
    const old = id ? clone.prepare(`SELECT * FROM ${c.table} WHERE id=?`).get(id) : null;
    if (c.slug) data.slug = U.slug(data.slug || data.name || data.title) || (old && old.slug) || 'preview-draft';
    const run = d => { const ks = Object.keys(d); return id ? (clone.prepare(`UPDATE ${c.table} SET ${ks.map(k => k + '=?').join(',')} WHERE id=?`).run(...Object.values(d), id), id) : clone.prepare(`INSERT INTO ${c.table}(${ks.join(',')}) VALUES(${ks.map(() => '?').join(',')})`).run(...Object.values(d)).lastInsertRowid; };
    let rid; try { rid = run(data); } catch (e) { try { data.slug = (old && old.slug) || (data.slug + '-preview'); rid = run(data); } catch (e2) { clone.close(); return res.json({ ok: false, error: 'Preview could not be built: ' + e2.message }); } }
    let url = '/', hash = '';
    if (c.table === 'home_sections') hash = '#' + (data.type === 'hero' ? 'hs-hero' : 'hs' + rid);
    else if (c.table === 'pages') url = '/pages/' + data.slug; else if (c.table === 'blog_posts') url = '/blog/' + data.slug;
    else if (c.table === 'categories') url = '/category/' + data.slug; else url = '/collections/' + data.slug;
    const tok = Preview.put(uid, { key: `r:${key}:${id}`, db: clone, settings: {} });
    return res.json({ ok: true, url: url + '?__pv=' + tok + hash });
  }
  res.status(400).json({ error: 'Bad request' });
}));

// ---------- admin search ----------
const SYN = { badlo: 'change edit', badal: 'change edit', badalna: 'change edit', change: 'edit', rang: 'colour color', color: 'colour', colour: 'color', dam: 'price', keemat: 'price', kimat: 'price', photo: 'image picture', foto: 'image', tasveer: 'image', kapda: 'silk background', kapde: 'silk background', silk: 'background video', gem: 'gems background', gems: 'gem background', hira: 'diamond gem', video: 'background video', hatao: 'delete remove', hata: 'delete remove', naya: 'new add create', nayi: 'new add create', naye: 'new add', jodo: 'add new', jodna: 'add new', banao: 'create new add', band: 'off disable hide', chalu: 'on enable show', number: 'phone whatsapp', mobile: 'phone', bhejna: 'shipping', delivery: 'shipping', paisa: 'payment', paise: 'payment', grahak: 'customer', slider: 'hero banner', banner: 'hero homepage slider', menu: 'navigation header', font: 'typography', akshar: 'font', likhai: 'text heading', heading: 'title', offer: 'coupon discount', discount: 'coupon', stock: 'inventory', maal: 'inventory stock', policy: 'pages', page: 'pages policy', contact: 'email phone address', gst: 'gstin tax', google: 'seo analytics', speed: 'animation', animation: 'animations background', scroll: 'scroll effect background', popup: 'welcome', announcement: 'ticker bar', ticker: 'announcement', home: 'homepage', homepage: 'home sections', logo: 'brand', sab: 'all', dikhao: 'show', chhupao: 'hide', size: 'small big', chota: 'small size', chote: 'small size', bada: 'big size' };
const labelOf = l => String(l).split(/[.(:]/)[0].trim();
let STATIC = null;
function buildStatic() {
  const out = [];
  nav.forEach(n => out.push({ t: n[0], s: 'Open section', u: n[1], p: n[2], kw: '' }));
  for (const [g, [gt, fields]] of Object.entries(GROUPS)) fields.forEach(f => out.push({ t: labelOf(f[1]), s: gt + ' · setting', u: `/admin/settings/${g}#f-${f[0]}`, p: gperm(g), kw: f[0].replace(/_/g, ' ') }));
  [['Visual editor: click on the page to edit it', '/admin/site/visual', 'content', 'tap preview edit page click anywhere seedha'], ['Add new product', '/admin/products/new', 'products', 'create product item upload naya maal'], ['Add homepage banner / slide', '/admin/r/home/new', 'content', 'hero banner slider new naya'], ['Add homepage section', '/admin/r/home/new', 'content', 'section block new'], ['Add coupon / offer', '/admin/r/coupons/new', 'marketing', 'discount code offer new'], ['Write blog post', '/admin/r/blog/new', 'blog', 'article new'], ['Add page', '/admin/r/pages/new', 'content', 'policy page new'], ['Add category', '/admin/r/categories/new', 'products', 'new'], ['Add collection', '/admin/r/collections/new', 'products', 'new'], ['Create manual order', '/admin/orders/new', 'orders', 'new order phone whatsapp'], ['Upload photos / video', '/admin/media', 'media', 'image media library upload'],
    ['Change logo', '/admin/settings/branding#f-logo_url', 'content', 'brand badlo'], ['Change website colours', '/admin/settings/branding#f-c_gold', 'content', 'theme rang color'], ['Change fonts', '/admin/settings/branding#f-font_head', 'content', 'typography text'], ['Change menu / header links', '/admin/settings/header#f-nav', 'content', 'navigation'], ['Change announcement bar text', '/admin/settings/header#f-announcements', 'content', 'top bar ticker'], ['Change background video (silk / kapda)', '/admin/settings/background#f-bg_video', 'content', 'moving cloth loop'], ['Turn animations off (make site lighter)', '/admin/settings/background#f-animations', 'content', 'lag hang speed'], ['Change WhatsApp number', '/admin/settings/general#f-whatsapp', 'settings', 'phone'], ['Change shipping charge', '/admin/settings/shipping#f-shipping_flat', 'shipping', 'delivery'], ['Maintenance mode on/off', '/admin/settings/general#f-maintenance', 'settings', 'site band']
  ].forEach(a => out.push({ t: a[0], s: 'Quick action', u: a[1], p: a[2], kw: a[3] }));
  return out;
}
const POPULAR = ['Add new product', 'Change background video (silk / kapda)', 'Add homepage banner / slide', 'Change logo', 'Orders', 'Upload photos / video', 'Change menu / header links', 'Change logo'];
function score(e, toks, qraw) {
  const title = e.t.toLowerCase(), hay = (e.t + ' ' + (e.kw || '') + ' ' + (e.s || '')).toLowerCase(); let sc = 0;
  for (const tk of toks) {
    const alts = [tk, ...(SYN[tk] ? SYN[tk].split(' ') : [])]; let best = 0;
    for (const a of alts) { if (title.split(/[^a-z0-9]+/).some(w => w.startsWith(a))) best = Math.max(best, a === tk ? 4 : 2.5); else if (title.includes(a)) best = Math.max(best, a === tk ? 3 : 1.8); else if (hay.includes(a)) best = Math.max(best, a === tk ? 1.5 : .8); }
    if (!best) return 0; sc += best;
  }
  if (title.startsWith(qraw)) sc += 3; return sc;
}
router.get('/api/search', (req, res) => {
  const raw = String(req.query.q || '').toLowerCase().trim().slice(0, 60); if (!STATIC) STATIC = buildStatic();
  const ok = e => !e.p || can(req.user, e.p);
  if (!raw) return res.json({ items: POPULAR.map(t => STATIC.find(e => e.t === t)).filter(e => e && ok(e)).map(e => ({ t: e.t, s: e.s, u: e.u })) });
  const toks = raw.split(/[^a-z0-9]+/).filter(Boolean); let items = [];
  STATIC.filter(ok).forEach(e => { const sc = score(e, toks, raw); if (sc) items.push({ t: e.t, s: e.s, u: e.u, sc }); });
  items.sort((a, b) => b.sc - a.sc);
  const seen = new Set(); items = items.filter(i => !seen.has(i.u) && seen.add(i.u)).slice(0, 9);
  if (raw.length >= 2) {
    const like = '%' + raw.replace(/[%_\\]/g, '') + '%', add = (rows, f) => rows.forEach(r => items.push(f(r)));
    const q = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch (e) { return []; } };
    if (can(req.user, 'products')) add(q('SELECT id,name,sku,status FROM products WHERE name LIKE ? OR sku LIKE ? OR tags LIKE ? ORDER BY id DESC LIMIT 6', like, like, like), r => ({ t: r.name, s: 'Product · ' + (r.sku || r.status), u: '/admin/products/' + r.id }));
    if (can(req.user, 'orders')) add(q('SELECT id,ref,name,status FROM orders WHERE ref LIKE ? OR name LIKE ? OR phone LIKE ? OR email LIKE ? ORDER BY id DESC LIMIT 5', like, like, like, like), r => ({ t: r.ref + ' · ' + r.name, s: 'Order · ' + U.statusLabel(r.status), u: '/admin/orders/' + r.id }));
    if (can(req.user, 'customers')) add(q("SELECT id,name,email FROM users WHERE role='customer' AND (name LIKE ? OR email LIKE ? OR phone LIKE ?) ORDER BY id DESC LIMIT 4", like, like, like), r => ({ t: r.name || r.email, s: 'Customer · ' + r.email, u: '/admin/customers/' + r.id }));
    if (can(req.user, 'content')) {
      add(q('SELECT id,title,slug FROM pages WHERE title LIKE ? OR slug LIKE ? LIMIT 4', like, like), r => ({ t: r.title, s: 'Page · edit with live preview', u: '/admin/r/pages/' + r.id }));
      add(q('SELECT id,type,title FROM home_sections WHERE title LIKE ? OR type LIKE ? OR subtitle LIKE ? ORDER BY sort LIMIT 5', like, like, like), r => ({ t: (r.title || r.type) + ' (' + r.type + ')', s: 'Homepage section · edit with live preview', u: '/admin/r/home/' + r.id }));
    }
    if (can(req.user, 'blog')) add(q('SELECT id,title FROM blog_posts WHERE title LIKE ? LIMIT 3', like), r => ({ t: r.title, s: 'Blog post', u: '/admin/r/blog/' + r.id }));
    if (can(req.user, 'products')) { add(q('SELECT id,name FROM categories WHERE name LIKE ? LIMIT 3', like), r => ({ t: r.name, s: 'Category', u: '/admin/r/categories/' + r.id })); add(q('SELECT id,name FROM collections WHERE name LIKE ? LIMIT 3', like), r => ({ t: r.name, s: 'Collection', u: '/admin/r/collections/' + r.id })); }
    if (can(req.user, 'marketing')) add(q('SELECT id,code FROM coupons WHERE code LIKE ? LIMIT 3', like), r => ({ t: r.code, s: 'Coupon', u: '/admin/r/coupons/' + r.id }));
  }
  res.json({ items: items.slice(0, 18).map(({ t, s, u }) => ({ t, s, u })) });
});


// ---------- Shiprocket: create shipment (order + courier + pickup) and sync tracking
router.post('/orders/:id/shiprocket', guard('orders'), A(async (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id); if (!o) return back(req, res, 'err', 'Order not found.');
  if(S('sr_enabled')!=='1'||o.np_booking||o.tracking_no)return back(req,res,'err','Check courier settings and existing booking.');
  if (!SR.configured()) return back(req, res, 'err', 'Shiprocket is not connected. Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD to .env and restart.');
  if (['cancelled', 'delivered', 'pending_payment'].includes(o.status)) return back(req, res, 'err', 'This order cannot be shipped in its current status (' + U.statusLabel(o.status) + ').');
  if (o.sr_shipment_id) return back(req, res, 'err', 'A Shiprocket shipment already exists for this order.');
  try {
    if(!db.prepare("UPDATE orders SET sr_shipment_id='booking' WHERE id=? AND COALESCE(sr_shipment_id,'')='' AND COALESCE(np_booking,'')=''").run(o.id).changes)return back(req,res,'err','Already booking a shipment.');
    let r;
    try { r = await SR.ship(o, JSON.parse(o.items)); }
    catch(e){db.prepare("UPDATE orders SET sr_shipment_id=NULL WHERE id=? AND sr_shipment_id='booking'").run(o.id);throw e;}
    db.prepare('UPDATE orders SET sr_order_id=?, sr_shipment_id=?, courier=?, tracking_no=?, tracking_url=? WHERE id=?').run(r.sr_order_id, r.sr_shipment_id, r.courier || o.courier || '', r.awb || o.tracking_no || '', r.awb ? SR.trackUrl(r.awb) : o.tracking_url || '', o.id);
    if (r.awb) Shop.setStatus(o.id, 'shipped', `Shipped with ${r.courier || 'courier'} (AWB ${r.awb}).`, req.user.email, 1);
    else db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(o.id, o.status, 'Shiprocket shipment created (courier to be assigned).', 0, req.user.email);
    if (r.awb && o.email) U.mail(o.email, `Your ${S('brand_name')} order ${o.ref} has shipped`, `<p>Hi ${o.name}, your order <b>${o.ref}</b> is on its way with ${r.courier || 'our courier'}.</p><p>Tracking number: <b>${r.awb}</b><br><a href="${SR.trackUrl(r.awb)}">Track your parcel</a></p>`);
    return back(req, res, r.warn ? 'err' : 'ok', r.warn || `Shipment created${r.awb ? ' · AWB ' + r.awb : ''}.`);
  } catch (e) { return back(req, res, 'err', 'Shiprocket: ' + e.message); }
}));
router.post('/orders/:id/shiprocket/sync', guard('orders'), A(async (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id); if (!o || o.np_booking || !o.tracking_no) return back(req, res, 'err', 'No tracking number on this order yet.');
  try {
    const t = await SR.track(o.tracking_no), td = t.tracking_data || {}, cur = td.shipment_track?.[0]?.current_status || '';
    const next = SR.mapStatus(cur);
    if (next && next !== o.status && !(o.status === 'delivered')) Shop.setStatus(o.id, next, 'Courier update: ' + cur, 'shiprocket', 1);
    if (td.track_url) db.prepare('UPDATE orders SET tracking_url=? WHERE id=?').run(td.track_url, o.id);
    return back(req, res, 'ok', 'Courier status: ' + (cur || 'no update yet'));
  } catch (e) { return back(req, res, 'err', 'Shiprocket: ' + e.message); }
}));
router.post('/integrations/test-more/:what', guard('settings'), A(async (req, res) => {
  try {
    if (req.params.what === 'shiprocket') { if (!SR.configured()) return back(req, res, 'err', 'Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD to .env first.'); await SR.ping(); return back(req, res, 'ok', 'Shiprocket login works.'); }
    if (req.params.what === 'google') { const g = require('../lib/auth').google(); if (!g.id || !g.secret) return back(req, res, 'err', 'Add the Google Client ID and Client Secret first.'); const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: 'test', client_id: g.id, client_secret: g.secret, redirect_uri: 'http://localhost/test', grant_type: 'authorization_code' }) }); const j = await r.json().catch(() => ({})); if (j.error === 'invalid_client') return back(req, res, 'err', 'Google rejected the Client ID or Secret.'); return back(req, res, 'ok', 'Google accepted the Client ID and Secret.'); }
  } catch (e) { return back(req, res, 'err', e.message); }
  back(req, res, 'err', 'Unknown test.');
}));

// ---------- Website Editor hub ----------
router.get('/site/visual', (req, res) => {
  if (!can(req.user, 'content')) return res.status(403).admin('msg', { title: 'Not allowed', msg: 'Your role does not have access to this section.' });
  let start = String(req.query.p || '/'); if (!/^\/[A-Za-z0-9\/_.\-]*$/.test(start)) start = '/';
  const tok = Preview.put(req.user.id, { key: 'visual', db: null, settings: {} });
  const q = (sql) => { try { return db.prepare(sql).all(); } catch (e) { return []; } };
  const groups = [['Main', [['/', 'Home'], ['/shop', 'Shop'], ['/new-arrivals', 'New arrivals'], ['/best-sellers', 'Best sellers'], ['/collections', 'Collections'], ['/offers', 'Offers'], ['/blog', 'Journal'], ['/cart', 'Bag']]],
    ['Pages', q("SELECT slug,title FROM pages WHERE status='published' ORDER BY title").map(r => ['/pages/' + r.slug, r.title])],
    ['Categories', q('SELECT slug,name FROM categories WHERE active=1').map(r => ['/category/' + r.slug, r.name])],
    ['Products', q("SELECT slug,name FROM products WHERE status='active' ORDER BY id LIMIT 40").map(r => ['/product/' + r.slug, r.name])],
    ['Journal posts', q("SELECT slug,title FROM blog_posts WHERE status='published' ORDER BY id DESC LIMIT 20").map(r => ['/blog/' + r.slug, r.title])]].filter(g => g[1].length);
  if (!groups.some(g => g[1].some(o => o[0] === start))) groups[0][1].push([start, start]);
  res.admin('visual', { title: 'Visual Editor', tok, start, src: start + '?__pv=' + tok, groups });
});
router.get('/site', (req, res) => {
  if (!can(req.user, 'content')) return res.status(403).admin('msg', { title: 'Not allowed', msg: 'Your role does not have access to this section.' });
  res.admin('site', { title: 'Website Editor', sections: db.prepare('SELECT id,type,title,visible,sort FROM home_sections ORDER BY sort,id').all(), pages: db.prepare('SELECT id,title,slug,status FROM pages ORDER BY title').all() });
});
module.exports = { buildStatic, score, SYN };
