const express = require('express'), router = express.Router();
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), M = require('../lib/media'), Shop = require('../lib/shop');
const visibility = require('../lib/page-visibility');
router.use(visibility.middleware);
const PER = 12;
const A = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// ---------- product queries ----------
function filters(q, base = []) {
  const w = [Shop.live, ...base], p = [];
  if (q.category) { w.push('p.category_id=(SELECT id FROM categories WHERE slug=?)'); p.push(q.category); }
  if (q.collection) { w.push('p.collection_id=(SELECT id FROM collections WHERE slug=?)'); p.push(q.collection); }
  if (q.min) { w.push('p.price>=?'); p.push(U.toPaise(q.min)); }
  if (q.max) { w.push('p.price<=?'); p.push(U.toPaise(q.max)); }
  if (q.colour) { w.push('p.colour=?'); p.push(q.colour); }
  if (q.sub) { w.push('p.subcategory=?'); p.push(q.sub); }
  if (q.occasion) { w.push("(',' || REPLACE(p.occasions,', ',',') || ',') LIKE ?"); p.push('%,' + q.occasion + ',%'); }
  if (q.stock === 'in') w.push('(p.track_stock=0 OR p.stock>0)');
  if (q.discount) { w.push('p.mrp>0 AND (p.mrp-p.price)*100.0/p.mrp>=?'); p.push(+q.discount || 0); }
  if (q.rating) { w.push("(SELECT AVG(rating) FROM reviews r WHERE r.product_id=p.id AND r.status='approved')>=?"); p.push(+q.rating || 0); }
  return { w, p };
}
const ORDER = { recommended: 'p.is_featured DESC, p.id DESC', newest: 'p.id DESC', popular: 'p.sold DESC, p.is_featured DESC, p.id DESC', price_asc: 'p.price ASC', price_desc: 'p.price DESC', discount: '(CASE WHEN p.mrp>0 THEN (p.mrp-p.price)*1.0/p.mrp ELSE 0 END) DESC', rating: "(SELECT IFNULL(AVG(rating),0) FROM reviews r WHERE r.product_id=p.id AND r.status='approved') DESC", best: 'p.sold DESC, p.id DESC' };
function find({ w, p }, order, page = 1, per = PER) {
  const where = w.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) n FROM products p WHERE ${where}`).get(...p).n;
  const rows = Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${where} ORDER BY ${ORDER[order] || ORDER.recommended} LIMIT ? OFFSET ?`).all(...p, per, (page - 1) * per));
  return { rows, total, pages: Math.max(1, Math.ceil(total / per)) };
}
function facets() {
  const live = `FROM products p WHERE ${Shop.live}`;
  return { colours: db.prepare(`SELECT colour v, COUNT(*) n ${live} AND colour!='' GROUP BY colour ORDER BY n DESC`).all(), subs: db.prepare(`SELECT subcategory v, COUNT(*) n ${live} AND subcategory!='' GROUP BY subcategory ORDER BY n DESC`).all(),
    occasions: [...new Set(db.prepare(`SELECT occasions o ${live}`).all().flatMap(r => String(r.o || '').split(',').map(s => s.trim()).filter(Boolean)))].sort(), range: db.prepare(`SELECT MIN(price) lo, MAX(price) hi ${live}`).get() };
}
function listing(req, res, opts) {
  const q = { ...req.query, ...(opts.fixed || {}) }; const page = Math.max(1, parseInt(q.page) || 1);
  const f = filters(q, opts.base || []); const r = find(f, q.sort || opts.sort || 'recommended', page);
  const qs = { ...req.query }; delete qs.page;
  res.page('listing', { title: opts.title, intro: opts.intro, crumbs: opts.crumbs || [], ...r, page, facets: facets(), qs, base: opts.path || req.path, sortKey: q.sort || opts.sort || 'recommended', view: req.query.view === 'list' ? 'list' : 'grid', extra: opts.extra,
    seo: { title: opts.seoTitle || `${opts.title} | VELVIQSTONE`, desc: opts.seoDesc || opts.intro || S('seo_desc'), image: r.rows[0]?.img, canonical: (page > 1 || Object.keys(qs).length) ? opts.path || req.path : undefined, noindex: !!(qs.min || qs.max || qs.colour || qs.occasion || qs.discount || qs.rating || qs.stock || qs.sub) }, banner: opts.banner });
}
// ---------- HOME ----------
function sectionProducts(ex) {
  const lim = ex.limit || 8; let rows;
  const L = `SELECT p.* FROM products p WHERE ${Shop.live}`;
  if (ex.source === 'new') rows = db.prepare(`${L} AND p.is_new=1 ORDER BY p.id DESC LIMIT ?`).all(lim);
  else if (ex.source === 'best') { rows = db.prepare(`${L} AND (p.is_best=1 OR p.sold>0) ORDER BY p.sold DESC, p.id DESC LIMIT ?`).all(lim); if (!rows.length) rows = db.prepare(`${L} AND p.is_featured=1 ORDER BY p.id DESC LIMIT ?`).all(lim); }
  else if (ex.source === 'trending') rows = db.prepare(`${L} AND p.is_trending=1 ORDER BY p.id DESC LIMIT ?`).all(lim);
  else if (ex.source === 'featured') rows = db.prepare(`${L} AND p.is_featured=1 ORDER BY p.id DESC LIMIT ?`).all(lim);
  else if (String(ex.source || '').startsWith('cat:')) rows = db.prepare(`${L} AND p.category_id=(SELECT id FROM categories WHERE slug=?) ORDER BY p.id DESC LIMIT ?`).all(ex.source.slice(4), lim);
  else rows = db.prepare(`${L} ORDER BY p.id DESC LIMIT ?`).all(lim);
  return Shop.decorate(rows);
}
router.get('/', (req, res) => {
  const secs = db.prepare('SELECT * FROM home_sections WHERE visible=1 ORDER BY sort,id').all().map(s => { let ex = {}; try { ex = JSON.parse(s.extra || '{}'); } catch (e) { } s.ex = ex; if (s.type === 'products') s.items = sectionProducts(ex);
    if (s.type === 'shoplook') { s.items = Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.slug IN (${(ex.slugs || ['_']).map(() => '?').join(',')})`).all(...(ex.slugs || ['_']))); s.hot = (ex.hotspots || []).map(h => ({ ...h, p: db.prepare('SELECT name,slug,price FROM products WHERE slug=?').get(h.slug) })).filter(h => h.p); }
    if (s.type === 'reviews') { s.items = db.prepare("SELECT r.*, p.name pname, p.slug pslug FROM reviews r JOIN products p ON p.id=r.product_id WHERE r.status='approved' ORDER BY r.id DESC LIMIT 6").all().map(r => ({ ...r, imgs: JSON.parse(r.images || '[]') })); if (!s.items.length) s.hidden = true; }
    if (s.type === 'social') s.items = db.prepare(`SELECT pi.url, pi.alt, p.slug FROM product_images pi JOIN products p ON p.id=pi.product_id WHERE ${Shop.live} AND pi.sort=0 ORDER BY p.id DESC LIMIT 6`).all();
    return s; }).filter(s => !s.hidden && visibility.sectionOn(s,res.locals.pageOn));
  const heroes = secs.filter(s => s.type === 'hero'); const firstHero = secs.findIndex(s => s.type === 'hero');
  const ordered = secs.filter((s, i) => s.type !== 'hero' || i === firstHero);
  res.page('home', { secs: ordered, heroes, seo: { title: S('seo_title'), desc: S('seo_desc'), image: heroes[0]?.image, home: true } });
});
// ---------- listings ----------
router.get('/shop', (req, res) => listing(req, res, { title: 'Shop All Jewellery', intro: 'Explore every VELVIQSTONE piece: artificial jewellery for everyday style and special occasions.', crumbs: [['Shop']], seoTitle: 'Shop Artificial Jewellery Online | VELVIQSTONE', path: '/shop' }));
router.get('/new-arrivals', (req, res) => listing(req, res, { title: 'New Arrivals', intro: 'Fresh designs, distinctive details and contemporary expressions of elegance.', base: ['p.is_new=1'], sort: 'newest', crumbs: [['New Arrivals']], path: '/new-arrivals' }));
router.get('/best-sellers', (req, res) => { const anyBest = db.prepare(`SELECT 1 FROM products p WHERE ${Shop.live} AND (p.is_best=1 OR p.sold>0) LIMIT 1`).get(); listing(req, res, { title: anyBest ? 'Best Sellers' : 'Featured Picks', intro: anyBest ? 'The pieces our customers keep coming back to.' : 'Our favourite styles right now.', base: [anyBest ? '(p.is_best=1 OR p.sold>0)' : 'p.is_featured=1'], sort: anyBest ? 'best' : 'recommended', crumbs: [['Best Sellers']], path: '/best-sellers' }); });
router.get('/trending', (req, res) => listing(req, res, { title: 'Trending Jewellery', intro: 'Statement-making designs and contemporary favourites.', base: ['p.is_trending=1'], crumbs: [['Trending']], path: '/trending' }));
router.get('/offers', (req, res) => { const cps = db.prepare("SELECT * FROM coupons WHERE audience='public' AND active=1 AND (ends_at IS NULL OR ends_at='' OR ends_at>=datetime('now')) AND (starts_at IS NULL OR starts_at='' OR starts_at<=datetime('now'))").all().filter(c=>require('../lib/coupon-controls').allowed(c,req.user)); listing(req, res, { title: 'Offers', intro: 'Pieces currently on sale, with the savings shown on every product.', base: ['p.mrp>p.price'], sort: 'discount', crumbs: [['Offers']], path: '/offers', extra: { coupons: cps } }); });
router.get('/gift-guide', (req, res) => { const pg = db.prepare("SELECT * FROM pages WHERE slug='gift-guide' AND status='published'").get(); listing(req, res, { title: 'Gift Guide', intro: 'Jewellery chosen to express what words sometimes cannot.', base: ["p.occasions LIKE '%Gifting%'"], crumbs: [['Gift Guide']], path: '/gift-guide', extra: { html: pg?.content } }); });
router.get('/occasions', (req, res) => { const o = req.query.o; if (o) return listing(req, res, { title: o, intro: `Jewellery for ${o.toLowerCase()}.`, fixed: { occasion: o }, path: '/occasions', crumbs: [['Occasions', '/occasions'], [o]] }); const list = facets().occasions; res.page('collections', { title: 'Shop by Occasion', intro: 'Every moment deserves a little shine.', items: list.map(n => ({ name: n, href: '/shop?occasion=' + encodeURIComponent(n), image: db.prepare(`SELECT pi.url FROM products p JOIN product_images pi ON pi.product_id=p.id WHERE ${Shop.live} AND p.occasions LIKE ? ORDER BY RANDOM() LIMIT 1`).get('%' + n + '%')?.url, description: '' })), seo: { title: 'Shop Jewellery by Occasion | VELVIQSTONE', desc: 'Everyday, festive, wedding, party and gifting jewellery.' } }); });
router.get('/category/:slug', (req, res, next) => { const c = db.prepare('SELECT * FROM categories WHERE slug=? AND active=1').get(req.params.slug); if (!c) return next(); listing(req, res, { title: c.name, intro: c.description, fixed: { category: c.slug }, crumbs: [['Shop', '/shop'], [c.name]], seoTitle: c.seo_title || `${c.name} | Artificial Jewellery | VELVIQSTONE`, seoDesc: c.seo_desc || c.description, path: '/category/' + c.slug, banner: c.image }); });
router.get('/collections', (req, res) => { const items = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.collection_id=c.id AND ${Shop.live}) n FROM collections c WHERE c.active=1 ORDER BY c.sort,c.id`).all().filter(c => c.n).map(c => ({ ...c, href: '/collections/' + c.slug })); res.page('collections', { title: 'Collections', intro: 'Curated edits for every mood and moment.', items, seo: { title: 'Jewellery Collections | VELVIQSTONE', desc: 'Browse curated artificial jewellery collections from VELVIQSTONE.' } }); });
router.get('/collections/:slug', (req, res, next) => { const c = db.prepare('SELECT * FROM collections WHERE slug=? AND active=1').get(req.params.slug); if (!c) return next(); listing(req, res, { title: c.name, intro: c.description, fixed: { collection: c.slug }, crumbs: [['Collections', '/collections'], [c.name]], seoTitle: c.seo_title || `${c.name} | VELVIQSTONE`, seoDesc: c.seo_desc || c.description, path: '/collections/' + c.slug, banner: c.image }); });
// ---------- search ----------
const SYN = { jhumki: 'jhumka', jhumkas: 'jhumka', jhumke: 'jhumka', earring: 'earrings', 'ear-ring': 'earrings', haar: 'necklace', chain: 'necklace', necklaces: 'necklace', kada: 'bracelet', bracelets: 'bracelet', studs: 'stud', chandbali: 'chandbali', chandbalis: 'chandbali', hoops: 'hoop', pendants: 'pendant', sets: 'set', 'ring': 'ring' };
function searchProducts(q, limit = 60) {
  const toks = String(q).toLowerCase().replace(/[^a-z0-9₹\s-]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6).map(t => Object.hasOwn(SYN,t) ? SYN[t] : t); if (!toks.length) return [];
  const cols = "(p.name||' '||IFNULL(p.sku,'')||' '||IFNULL(p.tags,'')||' '||IFNULL(p.subcategory,'')||' '||IFNULL(p.colour,'')||' '||IFNULL(c.name,'')||' '||IFNULL(p.short_desc,''))";
  const run = (ts, op) => !ts.length ? [] : db.prepare(`SELECT p.* FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE ${Shop.live} AND (${ts.map(() => cols + ' LIKE ?').join(op)}) ORDER BY p.is_featured DESC, p.id DESC LIMIT ${limit}`).all(...ts.map(t => '%' + t + '%'));
  let rows = run(toks, ' AND ');
  if (!rows.length) rows = run(toks.map(t => t.length > 4 ? t.slice(0, -1) : t), ' OR '); // simple typo tolerance
  if (!rows.length) rows = run(toks.filter(t => t.length > 3).map(t => t.slice(0, 4)).slice(0, 3), ' OR ');
  return rows;
}
router.get('/search', (req, res) => { const q = String(req.query.q || '').trim().slice(0, 80); let rows = q ? Shop.decorate(searchProducts(q)) : []; const sort = req.query.sort;
  if (sort === 'price_asc') rows.sort((a, b) => a.price - b.price); else if (sort === 'price_desc') rows.sort((a, b) => b.price - a.price);
  if (q) db.prepare('INSERT INTO search_log(q,results) VALUES(?,?)').run(q.toLowerCase(), rows.length);
  const trending = db.prepare("SELECT q, COUNT(*) n FROM search_log WHERE results>0 GROUP BY q ORDER BY n DESC, MAX(id) DESC LIMIT 6").all();
  const fallback = rows.length ? [] : Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.is_featured=1 ORDER BY p.id DESC LIMIT 4`).all());
  res.page('search', { q, rows, trending, fallback, seo: { title: q ? `Search: ${q} | VELVIQSTONE` : 'Search | VELVIQSTONE', noindex: true } }); });
router.get('/api/search', (req, res) => { const q = String(req.query.q || '').trim().slice(0, 60); if (q.length < 2 || !/[a-z0-9]/i.test(q)) return res.json({ products: [], cats: [] }); const rows = searchProducts(q, 6);
  const cats = db.prepare("SELECT name, slug FROM categories WHERE active=1 AND name LIKE ? LIMIT 3").all('%' + q + '%').map(c => ({ name: c.name, href: '/category/' + c.slug })).concat(db.prepare("SELECT name, slug FROM collections WHERE active=1 AND name LIKE ? LIMIT 3").all('%' + q + '%').map(c => ({ name: c.name, href: '/collections/' + c.slug })));
  res.json({ products: rows.map(p => ({ name: p.name, href: '/product/' + p.slug, price: U.rupees(p.price), img: M.img(db.prepare('SELECT url FROM product_images WHERE product_id=? ORDER BY sort LIMIT 1').get(p.id)?.url, 120) })), cats:cats.filter(c=>res.locals.pageOn(c.href)) }); });
// ---------- product ----------
const isStaff = u => u && u.role !== 'customer';
router.get('/product/:slug', (req, res, next) => {
  let p = db.prepare('SELECT p.*, c.name cat_name, c.slug cat_slug, co.name coll_name, co.slug coll_slug FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN collections co ON co.id=p.collection_id WHERE p.slug=?').get(req.params.slug);
  if (!p) return next();
  const live = db.prepare(`SELECT 1 FROM products p WHERE p.id=? AND ${Shop.live}`).get(p.id);
  if (!live && !(isStaff(req.user) && req.query.preview)) return next();
  p = Shop.decorate([p])[0]; const variants = db.prepare('SELECT * FROM variants WHERE product_id=? AND active=1 ORDER BY id').all(p.id);
  const reviews = db.prepare("SELECT * FROM reviews WHERE product_id=? AND status='approved' ORDER BY id DESC").all(p.id).map(r => ({ ...r, imgs: JSON.parse(r.images || '[]') }));
  let related = [];
  const rel = String(p.related || '').split(',').map(s => parseInt(s)).filter(Boolean);
  if (rel.length) related = Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.id IN (${rel.map(() => '?').join(',')})`).all(...rel));
  if (related.length < 4) related = related.concat(Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.id!=? AND (p.category_id=? OR p.collection_id=?) ORDER BY p.collection_id=? DESC, p.id DESC LIMIT 8`).all(p.id, p.category_id, p.collection_id, p.collection_id)).filter(x => !related.find(r => r.id === x.id))).slice(0, 4);
  const recentIds = (req.session.recent || []).filter(id => id !== p.id).slice(0, 4);
  const recent = recentIds.length ? Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.id IN (${recentIds.map(() => '?').join(',')})`).all(...recentIds)) : [];
  req.session.recent = [p.id, ...(req.session.recent || []).filter(id => id !== p.id)].slice(0, 8);
  const canReview = req.user && db.prepare("SELECT 1 FROM orders WHERE user_id=? AND status='delivered' AND items LIKE ?").get(req.user.id, `%"pid":${p.id},%`);
  const inWish = req.user ? !!db.prepare('SELECT 1 FROM wishlist WHERE user_id=? AND product_id=?').get(req.user.id, p.id) : (req.session.wish || []).includes(p.id);
  const specs = String(p.specs || '').split('\n').map(l => l.split(':')).filter(a => a.length > 1 && a[1].trim()).map(a => [a[0].trim(), a.slice(1).join(':').trim()]);
  const waText = `Hello VELVIQSTONE! I would like to order:\n${p.name} (SKU: ${p.sku})\nPrice: ${U.rupees(p.price)}\n${res.locals.baseUrl}/product/${p.slug}`;
  res.page('product', { p, variants, reviews, related, recent, canReview, inWish, specs, waText, avg: p.rating,
    seo: { title: p.seo_title || `${p.name} | VELVIQSTONE`, desc: p.seo_desc || p.short_desc, image: p.img, type: 'product', noindex: !live, canonical: '/product/' + p.slug },
    ld: { '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: p.sku, image: p.images.map(i => M.img(i.url)).map(u => u.startsWith('http') ? u : res.locals.baseUrl + u), description: p.short_desc || p.name, brand: { '@type': 'Brand', name: S('brand_name') }, color: p.colour || undefined, offers: { '@type': 'Offer', priceCurrency: 'INR', price: (p.price / 100).toFixed(2), availability: p.soldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', url: res.locals.baseUrl + '/product/' + p.slug, itemCondition: 'https://schema.org/NewCondition' }, ...(reviews.length ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.rating, reviewCount: reviews.length } } : {}) } });
});
router.get('/api/product/:slug', (req, res) => { const p = db.prepare(`SELECT p.* FROM products p WHERE p.slug=? AND ${Shop.live}`).get(req.params.slug); if (!p) return res.status(404).json({}); const d = Shop.decorate([p])[0]; res.json({ name: d.name, slug: d.slug, id: d.id, price: U.rupees(d.price), mrp: d.mrp > d.price ? U.rupees(d.mrp) : '', pct: d.pct, short: d.short_desc, img: M.img(d.img, 700), soldOut: d.soldOut, variants: db.prepare('SELECT id,label FROM variants WHERE product_id=? AND active=1').all(d.id) }); });
router.post('/reviews', A(async (req, res) => {
  if (!req.user) { res.flash('err', 'Please sign in to review a product you purchased.'); return res.redirect('/account/login'); }
  const pid = parseInt(req.body.product_id), rating = Math.min(5, Math.max(1, parseInt(req.body.rating) || 0));
  const bought = db.prepare("SELECT 1 FROM orders WHERE user_id=? AND status='delivered' AND items LIKE ?").get(req.user.id, `%"pid":${pid},%`);
  const p = db.prepare('SELECT slug FROM products WHERE id=?').get(pid); if (!p) return res.redirect('/');
  if (!bought) { res.flash('err', 'Only customers with a delivered order can review this product.'); return res.redirect('/product/' + p.slug); }
  const imgs = []; for (const f of (req.files || []).slice(0, 3)) { try { imgs.push((await M.save(f, { folder: 'reviews' })).url); } catch (e) { } }
  db.prepare('INSERT INTO reviews(product_id,user_id,name,rating,title,body,images,verified) VALUES(?,?,?,?,?,?,?,1)').run(pid, req.user.id, String(req.body.name || req.user.name).slice(0, 60), rating, String(req.body.title || '').slice(0, 100), String(req.body.body || '').slice(0, 1500), JSON.stringify(imgs));
  res.flash('ok', 'Thank you! Your review will appear after moderation.'); res.redirect('/product/' + p.slug);
}));
const activity=require('../lib/cart-activity');
// ---------- cart ----------
const save = req => { if(!req.session.cart?.length){delete req.session.coupon;delete req.session.checkoutAfter;require('../lib/store-alerts').clear(req);} if (req.user) db.prepare('UPDATE users SET cart_json=? WHERE id=?').run(JSON.stringify(req.session.cart || []), req.user.id); };
function cartView(req) {
  const t=Shop.totals(req.session.cart || [], req.session.coupon, req.user, req.user?.email);
  t.wallet=Shop.wallet(t.lines,req.user);
  return t;
}
function cartJson(req, res, extra = {}) { const t = cartView(req); if (t.couponError) { req.session.coupon=false; } res.app.render('partials/drawer-body', { ...res.locals, t, cartCount: t.count }, (e, html) => res.json({ count: t.count, html: e ? '' : html, subtotal: U.rupees(t.subtotal), lineTotals:t.lines.map(l=>U.rupees(l.total)), pricing:{code:t.coupon?.code||'',discount:t.discount?U.rupees(t.discount):0,shipping:t.shipping?U.rupees(t.shipping):'Free',tax:t.tax?U.rupees(t.tax):'',total:U.rupees(t.total),paise:t.total,savings:t.savings>0?U.rupees(t.savings):''}, ...extra })); }
router.post('/api/cart/add', (req, res) => {
  const pid = parseInt(req.body.pid), vid = parseInt(req.body.vid) || null, qty = Math.max(1, Math.min(10, parseInt(req.body.qty) || 1));
  const p = db.prepare(`SELECT p.* FROM products p WHERE p.id=? AND ${Shop.live}`).get(pid); if (!p) return res.status(404).json({ error: 'Product not found' });
  if (db.prepare('SELECT 1 FROM variants WHERE product_id=? AND active=1').get(pid) && !vid) return res.status(400).json({ error: 'Please choose a variant', needVariant: true });
  const v = vid ? db.prepare('SELECT * FROM variants WHERE id=? AND product_id=?').get(vid, pid) : null; const stock = v ? v.stock : p.stock;
  req.session.cart = req.session.cart || []; const ex = req.session.cart.find(i => i.pid === pid && (i.vid || null) === vid); const want = (ex ? ex.qty : 0) + qty;
  if (p.track_stock && want > stock) return res.status(400).json({ error: stock > 0 ? `Only ${stock} left in stock` : 'This piece is currently sold out' });
  if (ex) ex.qty = Math.min(10, want); else req.session.cart.push({ pid, vid, qty }); save(req); activity.record(req,'add',p.name); cartJson(req, res, { added: p.name });
});
router.post('/api/cart/update', (req, res) => { const pid = parseInt(req.body.pid), vid = parseInt(req.body.vid) || null, qty = parseInt(req.body.qty);
  const before=Shop.cartLines(req.session.cart).find(l=>l.pid===pid && (l.vid||null)===vid);
  if(!before||!Number.isFinite(qty))return cartJson(req,res);
  req.session.cart = (req.session.cart || []).map(i => i.pid === pid && (i.vid || null) === vid ? { ...i, qty: Math.min(10, qty) } : i).filter(i => i.qty > 0); save(req);
  if(before.qty!==qty)activity.record(req,qty>0?'change':'remove',before.name+' · '+before.qty+' → '+Math.max(0,Math.min(10,qty)));
  cartJson(req, res); });
router.post('/api/cart/coupon', (req,res)=>{
  const code=String(req.body.code||'').trim();
  if(req.body.remove===true||(!code&&req.body.remove==null)){
    const previous=cartView(req).coupon;
    req.session.coupon=false;if(previous)activity.record(req,'uncoupon',previous.code); // Suppress automatic offers until the bag is cleared or a code is applied.
    return cartJson(req,res,{ok:'Coupon removed'});
  }
  const result=Shop.couponCheck(code,Shop.cartLines(req.session.cart),req.user,req.user?.email);
  if(result.error)return cartJson(req,res,{error:result.error});
  req.session.coupon=result.coupon.code;activity.record(req,'coupon',result.coupon.code);
  cartJson(req,res,{ok:'Coupon '+result.coupon.code+' applied'});
});
router.get('/api/cart', (req, res) => cartJson(req, res));
router.get('/cart', (req, res) => { const t = cartView(req); if (t.couponError) req.session.coupon=false; res.page('cart', { t, seo: { title: 'Your Bag | VELVIQSTONE', noindex: true } }); });
router.post('/cart/save-for-later', (req, res) => { const pid = parseInt(req.body.pid); req.session.cart = (req.session.cart || []).filter(i => i.pid !== pid); if (req.user) db.prepare('INSERT OR IGNORE INTO wishlist VALUES(?,?)').run(req.user.id, pid); else req.session.wish = [...new Set([...(req.session.wish || []), pid])]; save(req); activity.record(req,'later',db.prepare('SELECT name FROM products WHERE id=?').get(pid)?.name||''); res.flash('ok', 'Moved to your wishlist.'); res.redirect('/cart'); });
// ---------- wishlist ----------
router.post('/api/wishlist', (req, res) => { const pid = parseInt(req.body.pid); if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(pid)) return res.status(404).json({}); let on;
  if (req.user) { const has = db.prepare('DELETE FROM wishlist WHERE user_id=? AND product_id=?').run(req.user.id, pid).changes; if (!has) db.prepare('INSERT INTO wishlist VALUES(?,?)').run(req.user.id, pid); on = !has; res.json({ on, count: db.prepare('SELECT COUNT(*) n FROM wishlist WHERE user_id=?').get(req.user.id).n }); }
  else { const w = new Set(req.session.wish || []); on = !w.has(pid); on ? w.add(pid) : w.delete(pid); req.session.wish = [...w]; res.json({ on, count: w.size }); } });
router.get('/api/wishlist/ids', (req, res) => res.json({ ids: req.user ? db.prepare('SELECT product_id FROM wishlist WHERE user_id=?').all(req.user.id).map(r => r.product_id) : (req.session.wish || []) }));
router.get('/wishlist', (req, res) => { const ids = req.user ? db.prepare('SELECT product_id FROM wishlist WHERE user_id=?').all(req.user.id).map(r => r.product_id) : (req.session.wish || []); const rows = ids.length ? Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live} AND p.id IN (${ids.map(() => '?').join(',')})`).all(...ids)) : []; res.page('wishlist', { rows, seo: { title: 'Wishlist | VELVIQSTONE', noindex: true } }); });
// ---------- tracking ----------
router.all('/track-order', require('../lib/guest-tracking'));
// ---------- CMS pages, contact, grievance ----------
router.get('/pages/:slug', (req, res, next) => { const pg = db.prepare("SELECT * FROM pages WHERE slug=? AND status='published'").get(req.params.slug); if (!pg) return next(); const faq = pg.slug === 'faq';
  res.page(pg.slug === 'size-guide' ? 'size-guide' : 'page', { pg, kind: pg.slug, others: db.prepare("SELECT slug,title FROM pages WHERE status='published'").all(), seo: { title: pg.seo_title || `${pg.title} | VELVIQSTONE`, desc: pg.seo_desc || pg.title, canonical: '/pages/' + pg.slug }, ld: faq ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [...pg.content.matchAll(/<summary>(.*?)<\/summary><p>(.*?)<\/p>/g)].map(m => ({ '@type': 'Question', name: m[1].replace(/<[^>]+>/g, ''), acceptedAnswer: { '@type': 'Answer', text: m[2].replace(/<[^>]+>/g, '') } })) } : null }); });
router.get('/size-guide', (req, res) => res.redirect(301, '/pages/size-guide'));
router.get('/grievance', (req, res) => res.page('grievance', { seo: { title: 'Grievance Redressal | VELVIQSTONE', desc: 'Submit a consumer grievance to VELVIQSTONE.' } }));
router.post('/grievance', (req, res) => { const b = req.body; if (b.website) return res.redirect('/'); if (!b.name || !/^\S+@\S+\.\S+$/.test(b.email || '') || !b.details) { res.flash('err', 'Please fill in your name, a valid email and the details of your complaint.'); return res.redirect('/grievance'); }
  const ref = U.ref('GRV'); db.prepare('INSERT INTO grievances(ref,name,email,phone,order_ref,details) VALUES(?,?,?,?,?,?)').run(ref, b.name.slice(0, 80), b.email.slice(0, 120), String(b.phone || '').slice(0, 20), String(b.order_ref || '').slice(0, 40), String(b.details).slice(0, 3000));
  U.mail(b.email, `Grievance received: ${ref}`, `<p>Dear ${U.esc(b.name)}, we have received your grievance (reference <b>${ref}</b>). We will acknowledge it within 48 hours and aim to resolve it within one month.</p>`); res.flash('ok', `Your complaint has been registered. Reference number: ${ref}. We will acknowledge it within 48 hours.`); res.redirect('/grievance'); });
router.post('/contact', (req, res) => { const b = req.body; if (b.website) return res.redirect('/pages/contact'); if (!b.name || !/^\S+@\S+\.\S+$/.test(b.email || '') || !b.message) { res.flash('err', 'Please enter your name, a valid email and a message.'); return res.redirect('/pages/contact'); }
  const ref = U.ref('TKT'); db.prepare('INSERT INTO tickets(ref,name,email,phone,order_ref,subject,message) VALUES(?,?,?,?,?,?,?)').run(ref, b.name.slice(0, 80), b.email.slice(0, 120), String(b.phone || '').slice(0, 20), String(b.order_ref || '').slice(0, 40), String(b.subject || 'General enquiry').slice(0, 120), String(b.message).slice(0, 3000));
  U.mail(S('email'), `New support message ${ref}`, `<p>${U.esc(b.name)} (${U.esc(b.email)}, ${U.esc(b.phone)}): ${U.esc(b.message)}</p>`); res.flash('ok', 'Thank you for reaching out to VELVIQSTONE. Our team will review your message and respond during our support hours.'); res.redirect('/pages/contact'); });
router.post('/newsletter', (req, res) => { const e = String(req.body.email || '').trim().toLowerCase(); const back = req.get('referer') || '/'; if (!/^\S+@\S+\.\S+$/.test(e) || !req.body.consent) { res.flash('err', 'Please enter a valid email and tick the consent box.'); return res.redirect(back); } db.prepare('INSERT OR IGNORE INTO subscribers(email) VALUES(?)').run(e); res.flash('ok', 'Thank you for subscribing to VELVIQSTONE.'); res.redirect(back); });
// ---------- blog ----------
router.get('/blog', (req, res) => { const posts = db.prepare("SELECT * FROM blog_posts WHERE status='published' AND published_at<=datetime('now') ORDER BY published_at DESC").all(); res.page('blog', { posts, seo: { title: 'The VELVIQSTONE Journal | Jewellery Styling & Care', desc: 'Styling ideas, jewellery care tips and gifting guides from VELVIQSTONE.' } }); });
router.get('/blog/:slug', (req, res, next) => { const post = db.prepare("SELECT * FROM blog_posts WHERE slug=? AND status='published'").get(req.params.slug); if (!post) return next(); const more = db.prepare("SELECT * FROM blog_posts WHERE status='published' AND id!=? ORDER BY published_at DESC LIMIT 3").all(post.id);
  res.page('post', { post, more, seo: { title: post.seo_title || post.title, desc: post.seo_desc || post.excerpt, image: post.image, type: 'article' }, ld: { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: post.title, datePublished: post.published_at, author: { '@type': 'Organization', name: post.author || S('brand_name') }, image: post.image } }); });
// ---------- SEO files ----------
router.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /account\nDisallow: /cart\nDisallow: /checkout\nDisallow: /api/\nDisallow: /track-order\nDisallow: /search\nSitemap: ${res.locals.baseUrl}/sitemap.xml\n`));
router.get('/sitemap.xml', (req, res) => { const b = res.locals.baseUrl; const u = ['/', '/shop', '/new-arrivals', '/best-sellers', '/trending', '/offers', '/collections', '/gift-guide', '/occasions', '/blog', '/grievance'];
  db.prepare("SELECT slug FROM categories WHERE active=1").all().forEach(c => u.push('/category/' + c.slug)); db.prepare("SELECT slug FROM collections WHERE active=1").all().forEach(c => u.push('/collections/' + c.slug));
  db.prepare(`SELECT slug FROM products p WHERE ${Shop.live}`).all().forEach(c => u.push('/product/' + c.slug)); db.prepare("SELECT slug FROM pages WHERE status='published' AND slug!='gift-guide'").all().forEach(c => u.push('/pages/' + c.slug)); db.prepare("SELECT slug FROM blog_posts WHERE status='published'").all().forEach(c => u.push('/blog/' + c.slug));
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.filter(res.locals.pageOn).map(x => `<url><loc>${b}${x}</loc></url>`).join('')}</urlset>`); });
router.get('/feed/products.xml', (req, res) => { const b = res.locals.baseUrl; const rows = Shop.decorate(db.prepare(`SELECT p.* FROM products p WHERE ${Shop.live}`).all()); res.type('application/xml').send(`<?xml version="1.0"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${U.esc(S('brand_name'))}</title><link>${b}</link>${rows.map(p => `<item><g:id>${U.esc(p.sku)}</g:id><title>${U.esc(p.name)}</title><description>${U.esc(p.short_desc || p.name)}</description><link>${b}/product/${p.slug}</link><g:image_link>${U.esc(p.img?.startsWith('http') ? p.img : b + p.img)}</g:image_link><g:availability>${p.soldOut ? 'out of stock' : 'in stock'}</g:availability><g:price>${(p.mrp / 100).toFixed(2)} INR</g:price><g:sale_price>${(p.price / 100).toFixed(2)} INR</g:sale_price><g:brand>${U.esc(S('brand_name'))}</g:brand><g:condition>new</g:condition></item>`).join('')}</channel></rss>`); });
router.get('/manifest.webmanifest', (req, res) => res.json({ name: S('brand_name'), short_name: S('brand_name'), start_url: '/', display: 'standalone', background_color: S('c_ivory'), theme_color: S('c_navy'), icons: [{ src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/brand/favicon-512.png', sizes: '512x512', type: 'image/png' }] }));
module.exports = router; module.exports.find = find; module.exports.filters = filters;
