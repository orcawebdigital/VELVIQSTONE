const bcrypt = require('bcryptjs');
const { router, guard, back, A, istToUtc, utcToIst, ROLES, range, stats } = require('./admin');
const db = require('../lib/db'), S = require('../lib/settings'), U = require('../lib/util'), M = require('../lib/media'), Shop = require('../lib/shop'), R = require('../lib/razorpay');
require('../lib/coupon-controls').mount(router,guard,back);
router.get('/coupon-customers',guard('marketing'),(req,res)=>{
  const n=Number(req.query.n);
  if(!Number.isSafeInteger(n)||n<0||n>1000000)return res.sendStatus(400);
  const min=n+(req.query.op==='above'?1:0);
  const statuses=req.query.mode==='confirmed'?"'confirmed','processing','packed','shipped','out_for_delivery','delivered'":"'delivered'";
  const rows=db.prepare(`SELECT u.id,u.name,COUNT(o.id) AS orders FROM users u
    LEFT JOIN orders o ON o.user_id=u.id AND o.status IN (${statuses}) AND coalesce(o.payment_status,'')!='refunded'
    WHERE u.role='customer' AND u.status='active' GROUP BY u.id HAVING COUNT(o.id)>=? ORDER BY orders DESC,u.id`).all(min);
  if(!require('./admin').can(req.user,'customers'))for(const row of rows)delete row.name;
  res.set('Cache-Control','no-store').json(rows);
});
router.get('/coupon-requests',guard('marketing'),(req,res)=>{
  const rows=db.prepare(`SELECT r.*,u.name,u.status FROM coupon_requests r JOIN users u ON r.user_id=u.id
    ORDER BY r.state='pending' DESC,r.id DESC LIMIT 150`).all();
  const choices=db.prepare("SELECT id,code FROM coupons WHERE audience='personal' AND active=1 ORDER BY code").all();
  for(const row of rows){
    if(!require('./admin').can(req.user,'customers'))delete row.name;
    if(row.state==='pending')row.choices=choices.filter(c=>grantable(c.id,row.user_id));
  }
  res.admin('coupon-requests',{title:'Coupon requests',rows});
});
function customerDefaults(req){
  const u=require('./admin').can(req.user,'customers')&&db.prepare("SELECT id FROM users WHERE role='customer' AND status='active' AND id=?").get(String(req.query.customer));
  return {audience:'personal',recipients:u?'#'+u.id:'',per_user:1};
}
router.get('/coupon-picker',guard('marketing'),guard('customers'),(req,res)=>{
  const q=String(req.query.q||'').trim().slice(0,120).replace(/^#/,'').toLowerCase();
  const rows=db.prepare(`SELECT id,name,email FROM users WHERE role='customer' AND status='active'
    AND (instr(lower(name),?) OR instr(lower(email),?) OR instr(phone,?) OR CAST(id AS TEXT)=? OR ?='')
    ORDER BY name COLLATE NOCASE,id LIMIT 41 OFFSET ?`).all(q,q,q,q,q,Math.min(10000000,Math.max(0,parseInt(req.query.start)||0)));
  res.set('Cache-Control','private, no-store').json({rows:rows.slice(0,40),more:rows.length>40});
});
function requestDefaults(id){
  if(!id)return {};
  const r=db.prepare("SELECT id,user_id FROM coupon_requests WHERE id=? AND state='pending'").get(id);
  return r?{requestId:r.id,recipients:'#'+r.user_id,audience:'personal',per_user:1}:{};
}
function grantable(id,uid){
  const c=db.prepare("SELECT * FROM coupons WHERE id=? AND audience='personal' AND active=1").get(id);
  if(!c||db.prepare('SELECT 1 FROM coupon_recipients WHERE coupon_id=? AND user_id=?').get(id,uid))return false;
  const user=db.prepare("SELECT * FROM users WHERE id=? AND role='customer' AND status='active'").get(uid);
  return user && !Shop.couponCheck(c.code,null,user,user.email,true).error;
}
router.post('/coupon-requests/:id',guard('marketing'),(req,res)=>{
  const done=db.transaction(()=>{
    const row=db.prepare("SELECT * FROM coupon_requests WHERE id=? AND state='pending'").get(req.params.id);
    if(!row || !['approve','decline'].includes(req.body.action))return false;
    const approve=req.body.action==='approve';
    const cid=approve?Number(req.body.coupon_id):null;
    if(approve){
      if(!Number.isSafeInteger(cid)||!grantable(cid,row.user_id))return false;
      db.prepare('INSERT INTO coupon_recipients(coupon_id,user_id) VALUES(?,?)').run(cid,row.user_id);
    }
    db.prepare('UPDATE coupon_requests SET state=?,coupon_id=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?')
      .run(approve?'approved':'declined',cid,row.id);
    return true;
  })();
  if(done)U.log(req,'coupon.request.'+req.body.action,String(req.params.id));
  back(req,res,done?'ok':'err',done?'Request updated.':'Check the request and choose an available personal coupon.','/admin/coupon-requests');
});
// ---------- generic CRUD resources ----------
const catOpts = () => db.prepare('SELECT id,name FROM categories ORDER BY sort,id').all().map(c => [c.id, c.name]);
const RES = {
  categories: { table: 'categories', title: 'Categories', perm: 'products', slug: true, cols: [['name', 'Name'], ['slug', 'Slug'], ['active', 'Active', 'bool'], ['sort', 'Sort']], fields: () => [['name', 'Name', 'text', { req: 1 }], ['slug', 'URL slug (auto if blank)', 'text'], ['description', 'Description', 'textarea'], ['image', 'Category image', 'image', { folder: 'categories' }], ['sort', 'Sort order', 'number'], ['active', 'Active (shown on store when it has products)', 'checkbox'], ['seo_title', 'SEO title', 'text'], ['seo_desc', 'SEO description', 'textarea']] },
  collections: { table: 'collections', title: 'Collections', perm: 'products', slug: true, cols: [['name', 'Name'], ['slug', 'Slug'], ['active', 'Active', 'bool'], ['sort', 'Sort']], fields: () => [['name', 'Name', 'text', { req: 1 }], ['slug', 'URL slug', 'text'], ['description', 'Description', 'textarea'], ['image', 'Collection banner', 'image', { folder: 'collections' }], ['sort', 'Sort order', 'number'], ['active', 'Active', 'checkbox'], ['seo_title', 'SEO title', 'text'], ['seo_desc', 'SEO description', 'textarea']] },
  coupons: { table: 'coupons', title: 'Coupons & Discounts', help:'Choose an audience when adding or editing a coupon.', perm: 'marketing', cols: [['code', 'Code'], ['type', 'Type'], ['value', 'Value'], ['audience','Audience'], ['min_order', 'Min order', 'rupees'], ['used', 'Used'], ['active', 'Active', 'bool']], fields: () => [['code', 'Coupon code', 'text', { req: 1 }], ['description', 'Description', 'text'], ['type', 'Type', 'select', { options: [['percent', 'Percentage discount'], ['fixed', 'Fixed amount (₹)'], ['freeship', 'Free shipping']] }], ['value', 'Value (% or ₹)', 'number'], ['min_order', 'Minimum order (₹)', 'rupees'], ['max_discount', 'Maximum discount (₹, 0 = none)', 'rupees'], ['starts_at', 'Starts (IST)', 'datetime'], ['ends_at', 'Expires (IST)', 'datetime'], ['usage_limit', 'Total usage limit (0 = unlimited)', 'number'], ['per_user', 'Uses per customer (0 = unlimited)', 'number'], ['first_order', 'First order only', 'checkbox'], ['category_id', 'Limit to category', 'select', { options: [['', 'All categories'], ...catOpts()] }], ['automatic', 'Apply automatically when eligible', 'checkbox'], ['active', 'Active (customers can use it)', 'checkbox']] },
  home: { table: 'home_sections', title: 'Homepage Sections', perm: 'content', order: 'sort,id', cols: [['sort', 'Order'], ['type', 'Type'], ['title', 'Heading'], ['visible', 'Visible', 'bool']], fields: () => [['type', 'Section type', 'select', { options: ['hero', 'highlights', 'categories', 'products', 'editorial', 'occasions', 'story', 'promo', 'shoplook', 'gifting', 'reviews', 'care', 'social', 'newsletter', 'faq', 'richtext', 'imagetext'].map(x => [x, x]) }], ['sort', 'Order (lower = higher on page)', 'number'], ['visible', 'Visible on homepage', 'checkbox'], ['title', 'Heading', 'text'], ['subtitle', 'Small label / subheading', 'text'], ['body', 'Text (for lists use one "Title | text" per line)', 'textarea'], ['button_text', 'Button label', 'text'], ['button_link', 'Button link', 'text'], ['image', 'Image', 'image', { folder: 'homepage' }], ['extra', 'Advanced options (JSON). Products: {"source":"new|best|trending|featured|cat:earrings","limit":8}. Hero: {"button2":["Label","/link"]}', 'textarea']], help: 'Hero sections are combined into one slideshow. Change the order numbers to rearrange sections.' },
  pages: { table: 'pages', title: 'Pages & Policies', perm: 'content', cols: [['title', 'Title'], ['slug', 'URL'], ['status', 'Status'], ['updated_at', 'Updated']], fields: () => [['title', 'Page title', 'text', { req: 1 }], ['slug', 'URL slug (/pages/slug)', 'text'], ['status', 'Status', 'select', { options: [['published', 'Published'], ['draft', 'Draft (hidden)']] }], ['content', 'Content (HTML). Tokens like {{email}}, {{phone_display}}, {{address}}, {{window}}, {{refund}} fill from Store Settings.', 'html'], ['seo_title', 'SEO title', 'text'], ['seo_desc', 'SEO description', 'textarea']], slug: true, html: ['content'], system: true },
  blog: { table: 'blog_posts', title: 'Blog', perm: 'blog', order: 'id DESC', slug: true, cols: [['title', 'Title'], ['category', 'Category'], ['status', 'Status'], ['published_at', 'Published']], fields: () => [['title', 'Title', 'text', { req: 1 }], ['slug', 'URL slug', 'text'], ['excerpt', 'Short excerpt', 'textarea'], ['content', 'Article (HTML)', 'html'], ['image', 'Featured image', 'image', { folder: 'blog' }], ['author', 'Author', 'text'], ['category', 'Category', 'text'], ['tags', 'Tags (comma separated)', 'text'], ['status', 'Status', 'select', { options: [['published', 'Published'], ['draft', 'Draft'], ['archived', 'Archived']] }], ['published_at', 'Publish date (IST, can be in the future)', 'datetime'], ['seo_title', 'SEO title', 'text'], ['seo_desc', 'SEO description', 'textarea']], html: ['content'] }
};
const cfg = (req, res, next) => { const c = RES[req.params.res]; if (!c) return next('route'); req.cfg = c; req.fields = c.fields(); res.locals.cfg = c; res.locals.rkey = req.params.res; next(); };
router.use('/r/:res', cfg, (req, res, next) => require('./admin').can(req.user, req.cfg.perm) ? next() : res.status(403).admin('msg', { title: 'Not allowed', msg: 'Your role does not have access to this section.' }));
require('../lib/page-visibility').mount(router,guard);
router.get('/r/:res', (req, res) => { const rows = db.prepare(`SELECT * FROM ${req.cfg.table} ORDER BY ${req.cfg.order || 'id'}`).all(); res.admin('list', { title: req.cfg.title, rows, pendingCoupons:req.cfg.table==='coupons'?db.prepare("SELECT COUNT(*) n FROM coupon_requests WHERE state='pending'").get().n:0 }); });
router.get('/r/:res/new', (req, res) => res.admin('form', { title: 'New · ' + req.cfg.title, row: { id: 0, ...(req.cfg.table==='coupons'?req.query.customer?customerDefaults(req):requestDefaults(req.query.request):{}), active: 1, visible: 1, status: req.params.res === 'coupons' ? '' : 'published', sort: 100, type: 'percent', extra: '{}' }, fields: req.fields }));
router.get('/r/:res/:id', (req, res, next) => { const row = db.prepare(`SELECT * FROM ${req.cfg.table} WHERE id=?`).get(req.params.id); if (!row) return next();
  if(req.cfg.table==='coupons' && row.audience==='personal')
    row.recipients=db.prepare('SELECT user_id FROM coupon_recipients WHERE coupon_id=? ORDER BY user_id').all(row.id).map(x=>'#'+x.user_id).join(', ');
  res.admin('form', { title: 'Edit · ' + req.cfg.title, row, fields: req.fields, revisions: req.params.res === 'pages' ? db.prepare('SELECT id,created_at FROM page_revisions WHERE page_id=? ORDER BY id DESC LIMIT 10').all(row.id) : [] }); });
router.post('/r/:res/save', A(async (req, res) => {
  if (req.uploadError) return back(req, res, 'err', req.uploadError); const b = req.body, id = parseInt(b.id) || 0, c = req.cfg; const data = {};
  for (const [k, , type] of req.fields) {
    if (type === 'checkbox') data[k] = b[k] ? 1 : 0; else if (type === 'number') data[k] = parseFloat(b[k]) || 0; else if (type === 'rupees') data[k] = U.toPaise(b[k]); else if (type === 'datetime') data[k] = istToUtc(b[k]);
    else if (type === 'image') { const f = (req.files || []).find(x => x.fieldname === k + '_file'); data[k] = f ? (await M.save(f, { folder: req.fields.find(x => x[0] === k)[3].folder })).url : (b[k] || ''); }
    else if (type === 'html' || (c.html || []).includes(k)) data[k] = U.clean(b[k]); else data[k] = String(b[k] ?? '').trim();
  }
  if (c.table === 'home_sections') { try { JSON.parse(data.extra || '{}'); } catch (e) { return back(req, res, 'err', 'Advanced options must be valid JSON.'); } data.extra = data.extra || '{}'; }
  const review=c.table==='coupons'&&b.request_id?requestDefaults(b.request_id):null;
  if(review && (!review.requestId||id||b.audience!=='personal'||b.recipients!==review.recipients||!data.active))
    return back(req,res,'err','Create an active personal coupon for this request only.','/admin/coupon-requests');
  const recipients=new Set(); let oldAudience;
  if (c.table === 'coupons') {
    const prev=id?db.prepare('SELECT audience FROM coupons WHERE id=?').get(id):null;
    oldAudience=prev?.audience;
    if(id&&!prev)return back(req,res,'err','Coupon no longer exists.');
    data.audience=String(b.audience||(!id||prev?.audience==='public'?'public':''));
    if(!['public','event','welcome','personal','manual'].includes(data.audience))
      return back(req,res,'err','Reload the coupon and choose its audience.');
    if(data.audience==='manual')data.automatic=0;
    if(data.audience!=='personal' && String(b.recipients||'').trim())
      return back(req,res,'err','Choose Selected customers only, or clear the recipient list before changing the audience.');
    if(data.audience==='personal'){
      const tokens=String(b.recipients||'').split(/[,;\s]+/).filter(Boolean);
      if(!tokens.length)return back(req,res,'err','Enter a registered customer email or #ID.');
      for(const token of tokens){
        const byId=/^#\d+$/.test(token);
        const u=db.prepare("SELECT id FROM users WHERE role='customer' AND "+(byId?'id':'email')+"=?").get(byId?token.slice(1):token);
        if(!u)return back(req,res,'err','Customer not found. Check each email or #ID.');
        recipients.add(u.id);
      }
    }
    if(data.audience==='welcome'){
      data.per_user=1;
      if(data.active && db.prepare("SELECT 1 FROM coupons WHERE audience='welcome' AND active=1 AND id!=? AND (coalesce(ends_at,'')='' OR substr(ends_at,1,16)>=strftime('%Y-%m-%d %H:%M','now'))").get(id))
        return back(req,res,'err','Edit or deactivate the current welcome coupon first.');
    }
    if(data.audience==='event' && (!data.starts_at || !data.ends_at))
      return back(req,res,'err','Set both the event start and expiry in IST.');
 data.code = data.code.toUpperCase().replace(/\s+/g, ''); if (!data.code) return back(req, res, 'err', 'Enter a coupon code.'); if (db.prepare('SELECT 1 FROM coupons WHERE code=? AND id!=?').get(data.code, id)) return back(req, res, 'err', 'That coupon code already exists.'); if (!data.category_id) data.category_id = null;
    if(data.active && data.type!=='freeship' && (!(data.value>0)||!Number.isFinite(data.value)||(data.type==='percent'&&data.value>100)))return back(req,res,'err','Enter a positive discount. Percentage discounts cannot exceed 100%.');
    if(data.active&&data.starts_at&&data.ends_at&&data.ends_at<data.starts_at)return back(req,res,'err','Coupon end must be after the start.');
  }
  if (c.slug) data.slug = U.uniqueSlug(c.table, data.slug || data.name || data.title, id || null);
  if (c.table === 'pages' && id) { const o = db.prepare('SELECT * FROM pages WHERE id=?').get(id); db.prepare('INSERT INTO page_revisions(page_id,title,content) VALUES(?,?,?)').run(id, o.title, o.content); data.updated_at = new Date().toISOString().slice(0, 19).replace('T', ' '); }
  if (c.table === 'blog_posts' && !data.published_at) data.published_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  db.transaction(()=>{
    const keys=Object.keys(data);
    let saved=id;
    if(id) db.prepare(`UPDATE ${c.table} SET ${keys.map(k=>k+'=?').join(',')} WHERE id=?`).run(...Object.values(data),id);
    else saved=db.prepare(`INSERT INTO ${c.table}(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')})`).run(...Object.values(data)).lastInsertRowid;
    if(review){
      const updated=db.prepare("UPDATE coupon_requests SET state='approved',coupon_id=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND state='pending'").run(saved,review.requestId);
      if(!updated.changes)throw Error('Request already processed');
    }
    if(c.table==='coupons' && (data.audience!=='welcome'||oldAudience!=='welcome')){
      const previous=db.prepare('SELECT user_id FROM coupon_recipients WHERE coupon_id=?').all(saved);
      const remove=db.prepare('DELETE FROM coupon_recipients WHERE coupon_id=? AND user_id=?');
      for(const {user_id} of previous)if(!recipients.has(user_id))remove.run(saved,user_id);
      const grant=db.prepare('INSERT OR IGNORE INTO coupon_recipients(coupon_id,user_id) VALUES(?,?)');
      for(const uid of recipients)grant.run(saved,uid);
    }
  })();
  U.log(req, c.table + (id ? '.update' : '.create'), data.name || data.title || data.code || ''); res.flash('ok', 'Saved.'); res.redirect(review?'/admin/coupon-requests':'/admin/r/' + req.params.res);
}));
router.post('/r/:res/:id/restore/:rev', (req, res) => { const rv = db.prepare('SELECT * FROM page_revisions WHERE id=? AND page_id=?').get(req.params.rev, req.params.id); if (rv) { const o = db.prepare('SELECT * FROM pages WHERE id=?').get(req.params.id); db.prepare('INSERT INTO page_revisions(page_id,title,content) VALUES(?,?,?)').run(o.id, o.title, o.content); db.prepare("UPDATE pages SET title=?, content=?, updated_at=datetime('now') WHERE id=?").run(rv.title, rv.content, o.id); } res.flash('ok', 'Revision restored.'); res.redirect('/admin/r/pages/' + req.params.id); });
router.post('/r/:res/:id/delete', (req, res) => { const row = db.prepare(`SELECT * FROM ${req.cfg.table} WHERE id=?`).get(req.params.id); if (!row) return res.redirect('/admin/r/' + req.params.res); if (req.cfg.system && row.system) return back(req, res, 'err', 'System pages cannot be deleted. You can hide them by setting them to Draft.'); if (req.params.res === 'categories' && db.prepare('SELECT 1 FROM products WHERE category_id=?').get(row.id)) return back(req, res, 'err', 'Move or delete the products in this category first.'); db.prepare(`DELETE FROM ${req.cfg.table} WHERE id=?`).run(row.id); U.log(req, req.cfg.table + '.delete', row.name || row.title || row.code); back(req, res, 'ok', 'Deleted.', '/admin/r/' + req.params.res); });
// ---------- settings ----------
const T = 'text', X = 'textarea', C = 'checkbox';
const GROUPS = {
  general: ['Business', [['brand_name', 'Brand name', T], ['legal_name', 'Legal business name (shown on invoices & policies)', T], ['business_type', 'Business category', T], ['email', 'Support email', T], ['phone', 'Phone (international, no spaces, e.g. +916265807575)', T], ['phone_display', 'Phone as shown to customers', T], ['whatsapp', 'WhatsApp number (digits with country code)', T], ['address', 'Business location / address', X], ['pincode', 'PIN code', T], ['gstin', 'GSTIN (if applicable)', T], ['pan', 'PAN (private, not shown publicly)', T], ['support_hours', 'Support hours', T], ['grievance_name', 'Grievance officer name', T], ['grievance_designation', 'Grievance officer designation', T], ['grievance_email', 'Grievance email', T], ['grievance_phone', 'Grievance phone', T], ['order_prefix', 'Order number prefix', T], ['guest_checkout', 'Allow guest checkout', C], ['registration_open', 'Allow customer registration', C], ['gst_enabled', 'Show GST breakup on invoices (prices are tax-inclusive)', C], ['maintenance', 'Maintenance mode (storefront shows a maintenance page)', C]]],
  branding: ['Logo & Design', [['logo_url', 'Main logo (wide)', 'image'], ['monogram_url', 'Logo mark / favicon source', 'image'], ['og_image', 'Social sharing image (1200×630)', 'image'], ['c_ink', 'Colour: ink / darkest', 'color'], ['c_velvet', 'Colour: velvet navy', 'color'], ['c_wine', 'Colour: velvet highlight', 'color'], ['c_gold', 'Colour: gold', 'color'], ['c_gold2', 'Colour: deep gold', 'color'], ['c_ivory', 'Colour: ivory', 'color'], ['c_beige', 'Colour: soft beige', 'color'], ['c_navy', 'Colour: logo navy', 'color'], ['font_head', 'Heading font (Google Fonts name)', T], ['font_body', 'Body font (Google Fonts name)', T], ['animations', 'Enable background animations (gems, silk, sparkles)', C], ['anim_speed', 'Animation speed (0.5 slow – 2 fast)', 'number']]],
  background: ['Background & Effects', [['animations', 'Turn background effects on (silk video + floating gems)', C], ['bg_mode', 'Background style', 'select', { options: [['video', 'Moving silk video (loop)'], ['image', 'Still image only'], ['none', 'Plain velvet colour']] }], ['bg_video', 'Background video (MP4, looping, under 12 MB). Upload or paste a link', 'video'], ['bg_poster', 'Background still image (shown while video loads, on slow phones, or when style = still image)', 'image'], ['bg_dim', 'Darkness over the background (0 = none, 0.9 = very dark)', 'number'], ['bg_scroll_fx', 'Scroll effect: gems and silk drift at different speeds while scrolling', C]]],
  hero: ['Hero Video', [['hero_video_on', 'Play a looping video behind the homepage hero', C], ['hero_video', 'Hero video, landscape 16:9 (MP4, HD). Upload or paste a link', 'video'], ['hero_video_mobile', 'Smaller hero video for phones (MP4, 720p, optional)', 'video'], ['hero_poster', 'Hero still image (shown while video loads or when motion is reduced)', 'image'], ['hero_dim', 'Darkness over the hero video so text stays readable (0 – 0.9)', 'number']]],
  reels: ['Reels & Posts', [['reel1_video', 'Reel 1 video (MP4, vertical 9:16, HD)', 'video'], ['reel1_poster', 'Reel 1 cover image', 'image'], ['reel1_link', 'Reel 1 link (Instagram reel URL, optional)', T],['reel2_video', 'Reel 2 video (MP4, vertical 9:16, HD)', 'video'], ['reel2_poster', 'Reel 2 cover image', 'image'], ['reel2_link', 'Reel 2 link (Instagram reel URL, optional)', T],['reel3_video', 'Reel 3 video (MP4, vertical 9:16, HD)', 'video'], ['reel3_poster', 'Reel 3 cover image', 'image'], ['reel3_link', 'Reel 3 link (Instagram reel URL, optional)', T],['reel4_video', 'Reel 4 video (MP4, vertical 9:16, HD)', 'video'], ['reel4_poster', 'Reel 4 cover image', 'image'], ['reel4_link', 'Reel 4 link (Instagram reel URL, optional)', T], ['instagram_url', 'Instagram profile URL (shows a Follow button)', T]]],
  login: ['Google & Login', [['login_google', 'Allow "Continue with Google" (needs the Client ID and Secret below)', C], ['google_client_id', 'Google Client ID (or set GOOGLE_CLIENT_ID in .env)', T], ['google_client_secret', 'Google Client Secret (safer: set GOOGLE_CLIENT_SECRET in .env and leave this empty)', T]]],
  nimbuspost: ['NimbusPost', [['np_enabled','Enable NimbusPost',C],['np_warehouse','Warehouse name',T],['np_name','Pickup contact',T],['np_phone','Pickup phone',T],['np_address','Street address',T],['np_city','City',T],['np_state','State',T],['np_pin','Pickup PIN code',T],['np_weight','Weight (grams)','number'],['np_length','Length (cm)','number'],['np_width','Width (cm)','number'],['np_height','Height (cm)','number']]],
  shiprocket: ['Shiprocket (courier)', [['sr_enabled','Enable Shiprocket',C],['sr_pickup', 'Pickup location name, exactly as in Shiprocket (Settings → Pickup addresses)', T], ['sr_weight', 'Default parcel weight in kg', 'number'], ['sr_length', 'Default parcel length (cm)', 'number'], ['sr_breadth', 'Default parcel breadth (cm)', 'number'], ['sr_height', 'Default parcel height (cm)', 'number']]],
  social: ['Social Media', [['instagram_url', 'Instagram profile URL (icon appears once filled)', T], ['facebook_url', 'Facebook page URL', T], ['youtube_url', 'YouTube channel URL', T]]],
  shipping: ['Shipping & Returns', [['shipping_flat', 'Standard shipping charge (₹)', 'number'], ['free_ship_min', 'Free shipping above (₹, 0 = never free)', 'number'], ['processing_time', 'Order processing time', T], ['delivery_time', 'Estimated delivery after dispatch', T], ['cod_enabled', 'Enable Cash on Delivery', C], ['return_window', 'Return window (days)', 'number'], ['refund_timeline', 'Refund initiation timeline', T], ['free_shipping_notice', 'Show free-shipping progress in bag', C]]],
  payments: ['Payments & WhatsApp', [['razorpay_enabled', 'Enable online payment (works once Razorpay keys are in .env)', C], ['whatsapp_enabled', 'Enable WhatsApp ordering', C], ['whatsapp_float', 'Show floating WhatsApp button', C], ['wa_support_msg', 'WhatsApp support message', X], ['wa_order_msg', 'WhatsApp order message. Tokens: {ref} {name} {phone} {items} {subtotal} {discount} {shipping} {total} {address} {payment}', X]]],
  header: ['Header & Announcements', [['nav', 'Main menu: one "Label | /link" per line (top-to-bottom order)', X], ['nav_visible', 'How many menu links to show in the header bar; the rest go under "More"', 'number'], ['announcements', 'Announcement bar messages (one per line, rotate automatically)', X], ['popup_enabled', 'Show welcome popup', C], ['popup_title', 'Popup heading', T], ['popup_text', 'Popup text', X], ['popup_link', 'Popup button link', T]]],
  seo: ['SEO & Analytics', [['seo_title', 'Homepage SEO title', T], ['seo_desc', 'Homepage meta description', X], ['ga_id', 'Google Analytics ID (loads only after cookie consent)', T], ['pixel_id', 'Meta Pixel ID (loads only after cookie consent)', T]]]
};
const gperm = g => g === 'seo' ? 'seo' : (g === 'header' || g === 'background' || g === 'reels' || g === 'hero') ? 'content' : g === 'shipping' ? 'shipping' : 'settings';
router.get('/settings/:g', (req, res, next) => { if (!require('./admin').can(req.user, gperm(req.params.g))) return res.status(403).admin('msg', { title: 'Not allowed', msg: 'Your role does not have access to this section.' }); const g = GROUPS[req.params.g]; if (!g) return next(); res.admin('settings', { title: g[0], groups: GROUPS, g: req.params.g, fields: g[1] }); });
router.post('/settings/:g', A(async (req, res, next) => { const g = GROUPS[req.params.g]; if (!g) return next(); const perm = gperm(req.params.g); if (!require('./admin').can(req.user, perm)) return res.status(403).send('Not allowed');
  for (const [k, , type] of g[1]) { if (type === 'checkbox') S.set(k, req.body[k] ? '1' : '0'); else if (type === 'image' || type === 'video') { const f = (req.files || []).find(x => x.fieldname === k + '_file'); S.set(k, f ? (await M.save(f, { folder: 'branding' })).url : (req.body[k] || '')); } else S.set(k, String(req.body[k] ?? '').trim()); }
  U.log(req, 'settings.' + req.params.g, 'updated'); res.flash('ok', 'Settings saved.'); res.redirect('/admin/settings/' + req.params.g); }));
router.get('/cart-activity',guard('customers'),require('../lib/cart-activity').page);
// ---------- customers ----------
router.get('/customers', guard('customers'), (req, res) => { const q = req.query.q; const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id AND o.status IN ('confirmed','processing','packed','shipped','out_for_delivery','delivered')) n, (SELECT IFNULL(SUM(total),0) FROM orders o WHERE o.user_id=u.id AND o.status IN ('confirmed','processing','packed','shipped','out_for_delivery','delivered')) spent FROM users u WHERE u.role='customer' ${req.query.deletion==='1'?'AND u.delete_requested=1':''} ${q ? 'AND (u.name LIKE @q OR u.email LIKE @q OR u.phone LIKE @q)' : ''} ORDER BY u.id DESC`).all(q ? { q: '%' + q + '%' } : {});
  if (req.query.export) return res.type('text/csv').attachment('customers.csv').send(U.csv([['Name', 'Email', 'Phone', 'Orders', 'Spent', 'Marketing consent', 'Status', 'Joined']].concat(rows.map(r => [r.name, r.email, r.phone, r.n, r.spent / 100, r.marketing ? 'yes' : 'no', r.status, r.created_at]))));
  res.admin('customers', { title: 'Customers', rows, q }); });
router.post('/customers/:id/profile-mail',guard('customers'),guard('settings'),require('../lib/profile-mail').send);
router.get('/customers/:id', guard('customers'), (req, res, next) => { const u = db.prepare("SELECT * FROM users WHERE id=? AND role='customer'").get(req.params.id); if (!u) return next(); res.set('Cache-Control','private, no-store').admin('customer', { title: u.name, u,
  mailStatus:require('./admin').can(req.user,'settings')?require('../lib/profile-mail').status(u.id):null, orders: db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(u.id), addrs: db.prepare('SELECT * FROM addresses WHERE user_id=?').all(u.id) }); });
router.post('/customers/:id', guard('customers'), (req, res) => { db.prepare('UPDATE users SET tags=?, notes=?, status=? WHERE id=? AND role=?').run(req.body.tags || '', req.body.notes || '', req.body.status === 'restricted' ? 'restricted' : 'active', req.params.id, 'customer'); U.log(req, 'customer.update', req.params.id); back(req, res, 'ok', 'Customer updated.'); });
router.post('/customers/:id/delete', guard('customers'), (req, res) => { const u = db.prepare("SELECT * FROM users WHERE id=? AND role='customer'").get(req.params.id); if (u) { db.prepare("UPDATE orders SET user_id=NULL WHERE user_id=?").run(u.id); db.prepare('DELETE FROM users WHERE id=?').run(u.id); U.log(req, 'customer.delete', u.email); } back(req, res, 'ok', 'Customer data deleted. Order records are kept without the account link for legal and accounting purposes.', '/admin/customers'); });
// ---------- reviews / returns / tickets / grievances / subscribers ----------
router.get('/reviews', guard('reviews'), (req, res) => res.admin('reviews', { title: 'Reviews', rows: db.prepare('SELECT r.*, p.name pname FROM reviews r JOIN products p ON p.id=r.product_id ORDER BY (r.status=\'pending\') DESC, r.id DESC').all().map(r => ({ ...r, imgs: JSON.parse(r.images || '[]') })) }));
router.post('/reviews/:id', guard('reviews'), (req, res) => { if (req.body.action === 'delete') db.prepare('DELETE FROM reviews WHERE id=?').run(req.params.id); else db.prepare('UPDATE reviews SET status=?, reply=? WHERE id=?').run(req.body.action === 'approve' ? 'approved' : req.body.action === 'reject' ? 'rejected' : req.body.status, req.body.reply || '', req.params.id); back(req, res, 'ok', 'Review updated.'); });
router.get('/returns', guard('returns'), (req, res) => res.admin('returns', { title: 'Returns & Refunds', rows: db.prepare('SELECT r.*, o.ref, o.name, o.total, o.delivered_at, o.id oid FROM returns r JOIN orders o ON o.id=r.order_id ORDER BY r.id DESC').all() }));
router.post('/returns/:id', guard('returns'), (req, res) => { const r = db.prepare('SELECT * FROM returns WHERE id=?').get(req.params.id); const st = req.body.status; db.prepare("UPDATE returns SET status=?, admin_note=?, refund_amount=?, updated_at=datetime('now') WHERE id=?").run(st, req.body.admin_note || '', U.toPaise(req.body.refund_amount), r.id);
  const map = { approved: 'return_approved', rejected: 'return_rejected', received: 'returned', refund_pending: 'refund_pending' }; if (map[st]) Shop.setStatus(r.order_id, map[st], (req.body.admin_note || 'Return ' + st), req.user.email); U.log(req, 'return.update', `${r.id} ${st}`); back(req, res, 'ok', 'Return updated. Use the order page to issue the refund.'); });
const inbox = (table, name) => { router.get('/' + name, guard('support'), (req, res) => res.admin('inbox', { title: name === 'tickets' ? 'Support Tickets' : 'Grievances', rows: db.prepare(`SELECT * FROM ${table} ORDER BY (status IN ('open','received')) DESC, id DESC`).all(), kind: name })); router.post('/' + name + '/:id', guard('support'), (req, res) => { const col = name === 'tickets' ? 'reply' : 'response'; const r = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.params.id); db.prepare(`UPDATE ${table} SET status=?, ${col}=? ${name === 'grievances' ? ", acknowledged_at=COALESCE(acknowledged_at, datetime('now'))" : ''} WHERE id=?`).run(req.body.status, req.body.reply || '', r.id); if (req.body.reply && req.body.notify) U.mail(r.email, `Re: ${r.ref}`, `<p>${U.esc(req.body.reply).replace(/\n/g, '<br>')}</p><p>Reference: ${r.ref}</p>`); back(req, res, 'ok', 'Saved.'); }); };
inbox('tickets', 'tickets'); inbox('grievances', 'grievances');
require('../lib/notices').mount(router,guard,back);
require('../lib/campaigns').mount(router,guard,back);
router.post('/subscribers/:id/delete', guard('marketing'), (req, res) => { db.prepare('DELETE FROM subscribers WHERE id=?').run(req.params.id); back(req, res, 'ok', 'Removed.'); });
// ---------- media ----------
router.get('/media', guard('media'), (req, res) => res.admin('media', { title: 'Media Library', rows: db.prepare('SELECT * FROM media ORDER BY id DESC LIMIT 200').all(), st: M.status() }));
router.post('/media', guard('media'), A(async (req, res) => { if (req.uploadError) return back(req, res, 'err', req.uploadError); let n = 0; for (const f of (req.files || [])) { try { await M.save(f, { folder: ['products', 'categories', 'collections', 'banners', 'homepage', 'blog', 'reviews', 'social', 'branding', 'media'].includes(req.body.folder) ? req.body.folder : 'media', alt: req.body.alt || '' }); n++; } catch (e) { res.flash('err', f.originalname + ': ' + e.message); } } if (n) res.flash('ok', `${n} file(s) uploaded.`); res.redirect('/admin/media'); }));
router.post('/media/:id/delete', guard('media'), A(async (req, res) => { const m = db.prepare('SELECT * FROM media WHERE id=?').get(req.params.id); if (m) { if (db.prepare('SELECT 1 FROM product_images WHERE url=?').get(m.url)) { db.prepare('DELETE FROM media WHERE id=?').run(m.id); } else await M.remove(m.url, m.public_id); } back(req, res, 'ok', 'Removed.'); }));
// ---------- payments & integrations ----------
router.get('/payments', guard('payments'), (req, res) => res.admin('payments', { title: 'Payments', rz: { configured: R.configured(), mode: R.mode(), webhook: !!process.env.RAZORPAY_WEBHOOK_SECRET, enabled: S('razorpay_enabled') === '1', url: res.locals.baseUrl + '/webhooks/razorpay' }, pays: db.prepare('SELECT p.*, o.ref FROM payments p LEFT JOIN orders o ON o.id=p.order_id ORDER BY p.id DESC LIMIT 50').all(), refunds: db.prepare('SELECT f.*, o.ref FROM refunds f JOIN orders o ON o.id=f.order_id ORDER BY f.id DESC LIMIT 50').all(), stuck: db.prepare("SELECT * FROM orders WHERE rzp_order_id IS NOT NULL AND payment_status='unpaid' ORDER BY id DESC LIMIT 20").all(), sums: db.prepare("SELECT IFNULL(SUM(total),0) paid, COUNT(*) n FROM orders WHERE payment_status='paid'").get() }));
router.post('/payments/reconcile/:id', guard('payments'), A(async (req, res) => { const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id); if (!R.configured()) return back(req, res, 'err', 'Razorpay is not configured.'); try { const r = await R.orderPayments(o.rzp_order_id); const ok = (r.items || []).find(p => p.status === 'captured' && p.amount === o.total); if (ok) { Shop.markPaid(o.id, ok.id, 'Payment found during reconciliation.'); return back(req, res, 'ok', 'Payment found and order marked paid.'); } back(req, res, 'ok', 'No captured payment found for this order on Razorpay.'); } catch (e) { back(req, res, 'err', e.message); } }));
router.get('/integrations', guard('settings'), (req, res) => res.admin('integrations', { title: 'Integrations', st: M.status(), rz: { configured: R.configured(), mode: R.mode(), webhook: !!process.env.RAZORPAY_WEBHOOK_SECRET }, smtp: U.smtpOn(), ga: !!S('ga_id'), px: !!S('pixel_id'), social: [['Instagram', S('instagram_url')], ['Facebook', S('facebook_url')], ['YouTube', S('youtube_url')]], wa: S('whatsapp'), cloud: M.configured(), goog: require('../lib/auth').methods(), googId: !!require('../lib/auth').google().id, np: require('../lib/nimbus').configured(), npMode: require('../lib/nimbus').mode(), npUrl: require('./nimbus-hook').url(), sr: require('../lib/shiprocket').configured() }));
router.post('/integrations/test/:what', guard('settings'), A(async (req, res) => { try { if (req.params.what === 'razorpay') { await R.ping(); return back(req, res, 'ok', 'Razorpay connection works.'); } if (req.params.what === 'cloudinary') { const r = await fetch(`https://api.cloudinary.com/v1_1/${process.env.CLOUDINARY_CLOUD_NAME}/ping`, { headers: { Authorization: 'Basic ' + Buffer.from(process.env.CLOUDINARY_API_KEY + ':' + process.env.CLOUDINARY_API_SECRET).toString('base64') } }); return back(req, res, r.ok ? 'ok' : 'err', r.ok ? 'Cloudinary connection works.' : 'Cloudinary rejected the credentials.'); } if (req.params.what === 'smtp') { const ok = await U.mail(S('email'), 'VELVIQSTONE test email', '<p>SMTP works.</p>'); return back(req, res, ok ? 'ok' : 'err', ok ? 'Test email sent to ' + S('email') : 'Could not send. Check SMTP settings.'); } } catch (e) { return back(req, res, 'err', 'Connection failed: ' + e.message); } back(req, res, 'err', 'Unknown test'); }));
router.post('/integrations/migrate', guard('settings'), A(async (req, res) => { try { const st = await M.migrate(() => { }); U.log(req, 'media.migrate', JSON.stringify(st)); back(req, res, st.failed ? 'err' : 'ok', `Migration finished: ${st.uploaded} uploaded, ${st.skipped} skipped, ${st.failed} failed.`); } catch (e) { back(req, res, 'err', e.message); } }));
// ---------- notifications, reports, staff, security, logs ----------
router.post('/notifications/alerts',guard('settings'),require('../lib/store-alerts').save);
router.get('/notifications', guard('notifications'), (req, res) => res.admin('notifications', { alerts:require('./admin').can(req.user,'settings')?require('../lib/store-alerts').dashboard():null, title: 'Notifications', low: db.prepare("SELECT * FROM products WHERE status='active' AND track_stock=1 AND stock<=low_stock ORDER BY stock").all(), pend: db.prepare("SELECT * FROM orders WHERE status IN ('pending_confirmation','pending_payment') ORDER BY id DESC LIMIT 15").all(), rets: db.prepare("SELECT r.*, o.ref FROM returns r JOIN orders o ON o.id=r.order_id WHERE r.status='requested'").all(), tix: db.prepare("SELECT * FROM tickets WHERE status='open' ORDER BY id DESC LIMIT 10").all(), grv: db.prepare("SELECT * FROM grievances WHERE status='received' ORDER BY id DESC LIMIT 10").all(), revs: db.prepare("SELECT COUNT(*) n FROM reviews WHERE status='pending'").get().n, del: db.prepare('SELECT COUNT(*) n FROM users WHERE delete_requested=1').get().n }));
router.get('/reports', guard('reports'), (req, res) => { if (req.query.sales) { const rg = range(req.query), st = stats(rg); return res.type('text/csv').attachment('sales-summary.csv').send(U.csv([['Date', 'Revenue (INR)', 'Orders', 'Page views']].concat(st.charts.days.map((d, i) => [d, st.charts.rev[i], st.charts.ord[i], st.charts.views[i]])))); } res.admin('reports', { title: 'Reports' }); });
router.get('/staff', guard('staff'), (req, res) => res.admin('staff', { title: 'Staff & Permissions', rows: db.prepare("SELECT * FROM users WHERE role!='customer' ORDER BY id").all(), roles: Object.keys(ROLES), perms: ROLES }));
router.post('/staff', guard('staff'), (req, res) => { const b = req.body, email = String(b.email || '').trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email) || String(b.password || '').length < 10 || !ROLES[b.role]) return back(req, res, 'err', 'Enter a valid email, a role and a password of at least 10 characters.'); if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return back(req, res, 'err', 'That email is already registered.'); db.prepare('INSERT INTO users(name,email,password_hash,role,verified) VALUES(?,?,?,?,1)').run(b.name || email, email, bcrypt.hashSync(b.password, 12), b.role); U.log(req, 'staff.create', `${email} ${b.role}`); back(req, res, 'ok', 'Staff member added.'); });
router.post('/staff/:id', guard('staff'), (req, res) => { if (+req.params.id === req.user.id) return back(req, res, 'err', 'You cannot change your own role or status.'); const b = req.body; if (ROLES[b.role]) db.prepare("UPDATE users SET role=?, status=? WHERE id=? AND role!='customer'").run(b.role, b.status === 'disabled' ? 'disabled' : 'active', req.params.id); if (b.status === 'disabled') db.prepare('DELETE FROM sessions WHERE sess LIKE ?').run(`%"uid":${+req.params.id}%`); U.log(req, 'staff.update', `${req.params.id} ${b.role} ${b.status}`); back(req, res, 'ok', 'Updated.'); });
router.get('/security', (req, res) => res.admin('security', { title: 'Security', logins: db.prepare("SELECT * FROM activity_log WHERE action LIKE 'admin.login%' ORDER BY id DESC LIMIT 15").all() }));
router.post('/security/password', (req, res) => { const b = req.body; if (!bcrypt.compareSync(b.current || '', req.user.password_hash) || String(b.password || '').length < 10 || b.password !== b.password2) return back(req, res, 'err', 'Check your current password. The new one must be 10+ characters and match.'); db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(b.password, 12), req.user.id); U.log(req, 'admin.password_changed', ''); back(req, res, 'ok', 'Password changed.'); });
router.post('/security/signout-all', (req, res) => { db.prepare('DELETE FROM sessions WHERE sess LIKE ? AND sid!=?').run(`%"uid":${req.user.id}%`, req.sessionID); back(req, res, 'ok', 'All other sessions were signed out.'); });
router.get('/logs', guard('staff'), (req, res) => res.admin('logs', { title: 'Activity Logs', rows: db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT 300').all() }));
module.exports = { RES, GROUPS, gperm };
