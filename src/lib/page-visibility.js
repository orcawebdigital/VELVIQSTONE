'use strict';
const db = require('./db');
const U = require('./util');
const builtins = new Map([
  ['/shop','Shop'], ['/collections','Collections'], ['/offers','Offers'],
  ['/new-arrivals','New arrivals'], ['/best-sellers','Best sellers'], ['/trending','Trending'],
  ['/occasions','Occasions'], ['/blog','Journal'], ['/track-order','Track order'],
  ['/grievance','Grievance redressal'], ['/search','Search'], ['/wishlist','Wishlist']
]);
const key = path => 'hidden_page:' + path;
function flags() {
  return new Set(db.prepare("SELECT key FROM settings WHERE key GLOB 'hidden_page:/*' AND value='1'").all()
    .map(r=>r.key.slice('hidden_page:'.length)).filter(p=>builtins.has(p)));
}
function visibility(baseUrl, current) {
  const off = flags();
  const published = new Set(db.prepare("SELECT slug FROM pages WHERE status='published'").all().map(p=>p.slug.toLowerCase()));
  const base = new URL(current,baseUrl);
  function visible(href) {
    if (!href || href[0]==='#') return true;
    let u;
    try { u=new URL(href,base); } catch { return true; }
    if (u.hostname.replace(/^www\./,'')!==base.hostname.replace(/^www\./,'')) return true;
    let path;
    try { path=decodeURIComponent(u.pathname).toLowerCase().replace(/\/+$/,''); } catch { return false; }
    if (path==='/size-guide' || path==='/gift-guide' || path==='/contact') path='/pages'+path;
    if (path.startsWith('/pages/')) return published.has(path.slice(7));
    if (off.has('/collections') && path.startsWith('/collections/')) return false;
    if (off.has('/blog') && path.startsWith('/blog/')) return false;
    return !off.has(path);
  }
  return visible;
}

// Only filter links in rendered storefront HTML. Never rewrite stored CMS content.
function filterHtml(html, on) {
  const terms = (paths) => paths.filter(([slug])=>on('/pages/'+slug)).map(([slug,label])=>
    '<a href="/pages/'+slug+'" target="_blank" rel="noopener">'+label+'</a>').join(' · ');
  const signup=[['terms','Terms'],['privacy','Privacy Policy']];
  const checkout=[['terms','Terms &amp; Conditions'],['privacy','Privacy Policy'],['shipping','Shipping'],['returns','Returns']];
  const info=[['shipping','Shipping'],['returns','Returns'],['cancellation','Cancellation']];
  if(checkout.some(([s])=>!on('/pages/'+s))){
    html=html.replace(/I agree to the <a href="\/pages\/terms"[^\n]*?(?=<\/span><\/label>|<\/label>)/g, part=>{
      const order=part.includes('/pages/shipping'), links=terms(order?checkout:signup);
      return links ? 'I agree to the '+links+'.' : 'I agree to the store policies.';
    });
  }
  if (info.some(([s])=>!on('/pages/'+s))) {
    const links=terms(info);
    html=html.replace(/Read the full <a href="\/pages\/shipping">[^\n]*? policies\./g,links?'Read more about '+links+'.':'');
  }
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<a\s+([^>]*?)>(?:(?!<a\s)[\s\S])*?<\/a\s*>/gi,(tag,attrs)=>{
    if(!attrs) return tag;
    const match=attrs.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    return !match || on(match[1]||match[2]||match[3]||'') ? tag : '';
  }).replace(/<div>\s*<h4>[^<]*<\/h4>\s*<\/div>/g,'');
}
function middleware(req,res,next) {
  if (/^\/(admin|webhooks)(\/|$)/i.test(req.path) || (/^\/api\//.test(req.path) && req.path!=='/api/search')) return next();
  const on = visibility(res.locals.baseUrl,req.path);
  res.locals.pageOn=on;
  const send=res.send;
  res.send=function(payload) {
    if(typeof payload==='string' && /^\s*<!doctype html/i.test(payload)) payload=filterHtml(payload,on);
    return send.call(this,payload);
  };
  if(!on(req.path) || (req.path==='/api/search' && !on('/search'))) {
    res.set('Cache-Control','no-store');
    if(req.path==='/api/search') return res.status(404).json({products:[],cats:[]});
    return res.status(404).page('error',{code:404,message:'This page is unavailable.',seo:{noindex:true,title:'Page not found'}});
  }
  next();
}
function sectionOn(section,on) {
  const byType={occasions:'/occasions',faq:'/pages/faq',care:'/pages/care',gifting:'/gift-guide'};
  if (!on(byType[section.type])) return false;
  return section.type==='hero' || !section.button_link || on(section.button_link);
}
function mount(router,guard) {
  router.get('/r/pages',guard('content'),(req,res)=>{
    const off=flags();
    const pages=db.prepare('SELECT id,slug,title,status,system FROM pages ORDER BY title COLLATE NOCASE').all();
    const storePages=Array.from(builtins,([url,title])=>({url,title,enabled:!off.has(url)}));
    res.admin('page-switches',{title:'Pages & Policies',pages,storePages});
  });
  router.post('/page-visibility',guard('content'),(req,res)=>{
    const {target,state}=req.body;
    if (req.query.__pv || !['on','off'].includes(state) || typeof target!=='string') return res.sendStatus(400);
    const enabled=state==='on';
    if (builtins.has(target)) {
      db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key(target),enabled?'0':'1');
    } else if (/^[1-9]\d*$/.test(target)) {
      const updated=db.prepare("UPDATE pages SET status=?,updated_at=datetime('now') WHERE id=?").run(enabled?'published':'draft',target);
      if(!updated.changes)return res.sendStatus(404);
    } else return res.sendStatus(400);
    U.log(req,'page.visibility',target+' '+state);
    res.flash('ok',enabled?'Page turned on.':'Page turned off. Public links are now hidden.');
    res.redirect(303,'/admin/r/pages');
  });
}
module.exports={middleware,mount,sectionOn,visibility,filterHtml};

