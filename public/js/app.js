(function () {
  'use strict';
  const checkout=document.querySelector('#coform');
  if(checkout?.querySelector('[data-checkout-progress]')){
    let timer,last=0,dirty=true,interacted=false,wasComplete=false;
    function report(force){
      if(!dirty||!interacted)return;
      const field=k=>checkout.elements.namedItem(k);
      const val=k=>field(k).value.trim();
      const complete=!(!['name','email','phone','line1','city','state','pincode'].every(val)
        ||!field('email').validity.valid||!/^\S+@\S+\.\S+$/.test(val('email'))
        ||! /^[6-9]\d{9}$/.test(val('phone').replace(/\D/g,'').slice(-10))||! /^[1-9]\d{5}$/.test(val('pincode')));
      if(!complete&&!wasComplete)return;
      if(complete!==wasComplete)force=true;
      wasComplete=complete;
      if(!force&&Date.now()-last<15000){timer=setTimeout(()=>report(false),15000);return;}
      dirty=false;last=Date.now();
      fetch('/checkout/progress',{method:'POST',credentials:'same-origin',keepalive:true,
        headers:{'content-type':'application/json','x-csrf-token':field('_csrf').value},
        body:JSON.stringify(complete?{complete:true,email:val('email')}:{complete:false})
      }).then(r=>{if(!r.ok)dirty=true}).catch(()=>{dirty=true;wasComplete=true});
    }
    function changed(){interacted=true;dirty=true;clearTimeout(timer);timer=setTimeout(()=>report(false),750)}
    checkout.addEventListener('input',changed);
    checkout.addEventListener('change',changed);
    checkout.addEventListener('click',e=>{if(e.target.closest('[data-addr],[data-check-coupon],.vs-wallet'))changed()});
    window.addEventListener('pagehide',()=>report(true));
    document.addEventListener('visibilitychange',()=>{if(document.hidden)report(true)});
  }

  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var csrf = ($('meta[name=csrf]') || {}).content, body = document.body, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }
  function api(url, data, method) { return fetch(url, { method: method || (data ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: data ? JSON.stringify(data) : undefined, credentials: 'same-origin' }).then(function (r) { return r.json().then(function (j) { j._ok = r.ok; return j; }); }); }
  var tt; function toast(m, err) { var t = $('#toast'); t.textContent = m; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(tt); tt = setTimeout(function () { t.className = 'toast'; }, 3200); }
  /* Keep support away from the sticky checkout controls. */
  const edge=$('.wa-edge');
  if(edge){
    const toggle=$('.wa-toggle',edge), chat=$('#wa-chat',edge);
    function setChat(show){
      chat.hidden=!show;
      toggle.setAttribute('aria-expanded',String(show));
      toggle.setAttribute('aria-label',show?'Hide WhatsApp chat':'Show WhatsApp chat');
    }
    toggle.addEventListener('click',()=>setChat(chat.hidden));
    document.addEventListener('click',e=>{if(!edge.contains(e.target)||chat.contains(e.target))setChat(false)});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!chat.hidden){setChat(false);toggle.focus()}});
    document.addEventListener('focusin',e=>{if(!edge.contains(e.target))setChat(false)});
    window.addEventListener('scroll',()=>{if(!chat.hidden)setChat(false)},{passive:true});
  }
  /* ---- drawers ---- */
  var openEl = null;
  function openD(el, focus) { closeAll(); el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); body.classList.add('lock'); openEl = el; if (focus) setTimeout(function () { focus.focus(); }, 300); }
  function closeAll() { if (openEl && openEl.id==='searchbox' && searchFrom) { clearTimeout(st); requestNo++; results.replaceChildren(); sq.value=""; document.querySelectorAll('.search-covered').forEach(n=>n.classList.remove('search-covered'));searchFrom.setAttribute('aria-expanded','false');body.classList.remove('search-in-header','search-in-dock');if(panel.contains(document.activeElement))searchFrom.focus({preventScroll:true});searchFrom=null; } $$('.drawer.open,.searchbox.open,.modal.open,.filters.open').forEach(function (e) { e.classList.remove('open'); e.setAttribute('aria-hidden', 'true'); }); body.classList.remove('lock'); openEl = null; }
  document.addEventListener('click', function (e) {
    var o = e.target.closest('[data-open]');
    if (o) { var k = o.dataset.open; if (k === 'cart') { openD($('#drawer-cart')); loadCart(); } else if (k === 'menu') openD($('#drawer-menu')); else if (k === 'search') showSearch(o); else if (k === 'filters') openD($('#filters')); return; }
    if (e.target.closest('[data-close]') || e.target.classList.contains('modal')) { closeAll(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeAll(); var lb = $('#lb'); if (lb) lb.hidden = true; } });
  /* ---- cart ---- */
  function setCount(n) { $$('[data-cartcount]').forEach(function (b) { b.textContent = n; b.hidden = !n; }); }
  function render(j) {
    if(j.pricing && $('#coTotal')){
      if(!j.count){location.assign('/cart');return;}
      // Keep checkout item quantities in sync when the bag drawer is edited.
      if(j.html && j.lineTotals){
        const temp=document.createElement('template');
        temp.innerHTML=j.html;
        const wallet=temp.content.querySelector('.vs-wallet');
        if(wallet) $('.cosum .vs-wallet')?.replaceWith(wallet);
        const list=temp.content.querySelector('.dlines');
        if(list){
          list.querySelectorAll('.qty').forEach((node,i)=>{
            const qty=node.querySelector('span').textContent;
            const text=document.createElement('span');
            text.textContent='Qty '+qty+' · '+j.lineTotals[i];
            node.parentNode.querySelector('span').replaceWith(text);
            node.remove();
          });
          $('.cosum .dlines').replaceWith(list);
        }
      }
      const p=j.pricing, box=$('[data-check-coupon]'),input=$('input',box);
      box.dataset.applied=p.code; input.value=p.code;input.readOnly=!!p.code;
      $('button',box).textContent=p.code?'Remove':'Apply';
      $('#coSub').textContent=j.subtotal;$('#coCode').textContent=p.code;
      $('#coDiscount').hidden=!p.code;$('#coDiscount b').textContent=!p.discount?'Free shipping':'-'+p.discount;
      $('#coDelivery').textContent=$('#coShip').textContent=p.shipping;
      $('#coTax').hidden=!p.tax;$('#coTax span:last-child').textContent=p.tax;
      $('#coTotal').textContent=p.total;$('#coSave').hidden=!p.savings;$('#coSave span').textContent=p.savings;
      $('[name=review_total]').value=p.paise;$('[name=review_coupon]').value=p.code;
    }
    setCount(j.count); var d = $('#drawer-body'); if (d && j.html != null) d.innerHTML = j.html; var p = $('#cartpage'); if (p && j.html != null) p.innerHTML = j.html; }
  function loadCart() { api('/api/cart').then(render); }
  document.addEventListener('click', function (e) {
    var q = e.target.closest('[data-q]'); if (q) { var a = q.dataset.q.split(':'); api('/api/cart/update', { pid: +a[0], vid: +a[1] || null, qty: +a[2] }).then(render); return; }
    var add = e.target.closest('[data-add]'); if (add) {
      var f = add.dataset.pf ? $(add.dataset.pf) : add.closest('[data-pform]'); var qty = f && $('[data-qty]', f) ? +$('[data-qty]', f).value || 1 : 1; var v = f && $('[data-var]', f); var vid = v && v.value ? +v.value : null;
      add.disabled = true; api('/api/cart/add', { pid: +add.dataset.add, vid: vid, qty: qty }).then(function (j) { add.disabled = false;
        if (!j._ok) { toast(j.error || 'Could not add to bag', true); if (j.needVariant && v) v.focus(); return; }
        render(j); if (add.dataset.go) { location.href = add.dataset.go; return; } toast('Added to your bag: ' + (j.added || '')); openD($('#drawer-cart')); }).catch(function () { add.disabled = false; toast('Something went wrong', true); });
    }
  });
  let updatingCoupon=false;
  document.addEventListener('click',e=>{
    const pick=e.target.closest('[data-pick-code]');
    if(!pick || pick.disabled)return;
    const box=pick.closest('.vs-wallet').previousElementSibling;
    if(box?.matches('[data-check-coupon],[data-coupon]'))changeCoupon(box,pick.dataset.pickCode);
  });
  async function changeCoupon(box,selected){
    if(updatingCoupon)return;
    const btn=$('button',box),field=$('input',box),remove=!selected&&!!box.dataset.applied,place=$('#placeBtn');
    const notice=$('#coNotice'),old=place&&place.disabled;
    function message(msg,err){if(notice){notice.textContent=msg;notice.className=err?'err':'';}toast(msg,err);}
    if(!remove&&!selected&&!field.value.trim()){message('Enter a coupon code',true);field.focus();return;}
    updatingCoupon=true; btn.disabled=true;if(place)place.disabled=true;
    try{
      const j=await api('/api/cart/coupon',{code:remove?'':(selected||field.value.trim()),remove});
      if(j.pricing)render(j);
      message(j.error||j.ok||'Please try again',!!j.error);
    }catch{message('Could not update the coupon. Please refresh and check your total.',true);}
    finally{updatingCoupon=false;btn.disabled=false;if(place)place.disabled=old;}
  }
  document.addEventListener('submit',function(e){
    if(e.target.matches('[data-coupon]')){e.preventDefault();changeCoupon(e.target);}
    if(e.target.id==='coform'&&updatingCoupon)e.preventDefault();
  });
  document.addEventListener('click',function(e){
    const b=e.target.closest('[data-check-coupon] button');
    if(b)changeCoupon(b.closest('[data-check-coupon]'));
  });
  document.addEventListener('keydown',function(e){
    if(e.key==='Enter'&&e.target.matches('[data-check-coupon] input')){
      e.preventDefault();if(!e.target.readOnly)changeCoupon(e.target.closest('[data-check-coupon]'));
    }
  });
  /* ---- wishlist ---- */
  function mark(ids) { $$('[data-wish]').forEach(function (b) { b.classList.toggle('on', ids.indexOf(+b.dataset.wish) > -1); }); }
  api('/api/wishlist/ids').then(function (j) { if (j.ids) mark(j.ids); });
  document.addEventListener('click', function (e) { var w = e.target.closest('[data-wish]'); if (!w) return; e.preventDefault(); api('/api/wishlist', { pid: +w.dataset.wish }).then(function (j) { $$('[data-wish="' + w.dataset.wish + '"]').forEach(function (b) { b.classList.toggle('on', j.on); }); $$('[data-wishcount]').forEach(function (b) { b.textContent = j.count; b.hidden = !j.count; }); toast(j.on ? 'Saved to wishlist' : 'Removed from wishlist'); }); });
  /* ---- quick view ---- */
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-qv]'); if (!b) return; api('/api/product/' + b.dataset.qv).then(function (p) { if (!p.name) return; var m = $('#qv');
    $('#qv-body').innerHTML = '<button class="ico x" data-close aria-label="Close" style="position:absolute;right:8px;top:8px;z-index:3;background:#fff"><svg class="ic"><use href="#i-close"/></svg></button><div class="qvg" data-pform><img src="' + esc(p.img) + '" alt="' + esc(p.name) + '"><div><h3 class="h4">' + esc(p.name) + '</h3><div class="pricebox"><b style="font-size:1.6rem">' + esc(p.price) + '</b>' + (p.mrp ? '<s>' + esc(p.mrp) + '</s><em>' + p.pct + '% OFF</em>' : '') + '</div><p>' + esc(p.short || '') + '</p>' +
      (p.variants.length ? '<select data-var><option value="">Choose option</option>' + p.variants.map(function (v) { return '<option value="' + v.id + '">' + esc(v.label) + '</option>'; }).join('') + '</select>' : '') +
      (p.soldOut ? '<b>Sold out</b>' : '<button class="btn" data-add="' + p.id + '">Add to bag</button>') + '<a class="btn ghost dk" href="/product/' + esc(p.slug) + '">View full details</a></div></div>'; openD(m); quickPhotos(b,m); }); });
  /* Compact search with live product suggestions */
  const panel = $('#searchbox'), sq = $('#sq'), results = $('#sres');
  let st, searchFrom, requestNo = 0;
  function positionSearch(){
    if(!searchFrom)return;
    const dock=!!searchFrom.closest('.bottom-nav');
    const rect=searchFrom.getBoundingClientRect();
    if(!rect.width){closeAll();return}
    const viewport=window.visualViewport;
    const height=viewport?viewport.height:innerHeight;
    const y=viewport?viewport.offsetTop:0;
    const row=searchFrom.closest('.hdr-in');
    const menu=row?.querySelector('[data-open=menu]')?.getBoundingClientRect();
    const left=menu?.width?menu.right+4:10;
    const end=Math.min(innerWidth-10,rect.right);
    const width=dock?Math.min(innerWidth-24,320):Math.min(282,Math.max(150,end-left));
    panel.style.width=width+'px';
    panel.style.left=(dock?(innerWidth-width)/2:Math.max(8,end-width))+'px';
    const top=dock?Math.min(rect.top+rect.height/2-20,y+height-49):Math.max(y+4,rect.top+rect.height/2-20);
    panel.style.top=top+'px';
    results.style.maxHeight=Math.max(50,Math.min(345,dock?top-y-16:y+height-top-56))+'px';
    panel.classList.toggle('from-dock',dock);if(row)row.querySelectorAll('.logo,.nav > *').forEach(n=>n.classList.toggle('search-covered',n.getBoundingClientRect().right>end-width-8));
  }
  function showSearch(trigger){
    if(!panel)return;
    if(searchFrom===trigger){closeAll();return}
    closeAll();
    searchFrom=trigger;
    openEl=panel;
    trigger.setAttribute('aria-expanded','true');
    body.classList.add(trigger.closest('.bottom-nav')?'search-in-dock':'search-in-header');
    positionSearch();
    panel.classList.add('open');
    panel.setAttribute('aria-hidden','false');
    sq.focus({preventScroll:true});
  }
  if(panel){
    document.querySelector('[data-retry-search]')?.addEventListener('click',()=>{const trigger=document.querySelector('.hdr-act [data-open=search]');if(trigger){showSearch(trigger);sq.value=(new URLSearchParams(location.search).get('q')||'').slice(0,60);sq.select()}});
    window.addEventListener('resize',positionSearch);
    window.addEventListener('scroll',positionSearch,{passive:true});
    window.visualViewport?.addEventListener('resize',positionSearch);
    window.visualViewport?.addEventListener('scroll',positionSearch);
    function outside(e){
      if(searchFrom && !panel.contains(e.target) && !searchFrom.contains(e.target))closeAll();
    }
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    panel.querySelector('form').addEventListener('submit',function(e){
      if(!sq.value.trim()){e.preventDefault();sq.focus()}
    });
    sq.addEventListener('input', function(){
      const v=sq.value.trim(), id=++requestNo;
      clearTimeout(st);
      results.replaceChildren();
      if(v.length<2) return;
      st=setTimeout(async function(){
        try {
          const data=await api('/api/search?q='+encodeURIComponent(v));
          if(id!==requestNo) return;
          const frag=document.createDocumentFragment();
          function link(href,text) {
            const a=document.createElement('a');
            a.href=href; a.textContent=text; frag.append(a); return a;
          }
          data.cats.forEach(c=>link(c.href,c.name).className='result-cat');
          data.products.forEach(p=>{
            const a=link(p.href,'');
            const image=new Image(), title=document.createElement('span'),price=document.createElement('b');
            image.src=p.img; image.alt=''; title.textContent=p.name; price.textContent=p.price;
            a.append(image,title,price);
          });
          if(data.products.length||data.cats.length){
            link('/search?q='+encodeURIComponent(v),'View all results →').className='result-all';
          }else{
            const empty=document.createElement('p');
            empty.className='no-match';
            empty.textContent='No matches found. Try earrings or pearl.';
            frag.append(empty);
          }
          results.replaceChildren(frag);
        } catch(e) {
          if (id===requestNo) results.textContent='Press Enter to search.';
        }
      },170);
    });
  }
  var tocBox = document.querySelector('.pg-toc'), tocNav = document.querySelector('[data-toc]'), art = document.querySelector('.pgmain .prose');
  if (tocBox && tocNav && art && !art.classList.contains('faq')) {
    var th = art.querySelectorAll('h2,h3'); if (th.length > 2) {
      th.forEach(function (h, i) { h.id = h.id || ('s' + (i + 1)); var a = document.createElement('a'); a.href = '#' + h.id; a.textContent = h.textContent; if (h.tagName === 'H3') a.className = 'tsub'; tocNav.appendChild(a); });
      tocBox.hidden = false;
      if ('IntersectionObserver' in window) { var links = [].slice.call(tocNav.children), tio = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) links.forEach(function (l) { l.classList.toggle('on', l.getAttribute('href') === '#' + e.target.id); }); }); }, { rootMargin: '-15% 0px -75% 0px' }); th.forEach(function (h) { tio.observe(h); }); }
    }
  }
  /* ---- highlight the page you are on (header, More, mobile bottom bar, drawer) ---- */
  (function () {
    var path = (window.__PATH || location.pathname).split('?')[0].replace(/\/+$/, '') || '/';
    var SHOP = ['/shop', '/category', '/product', '/new-arrivals', '/best-sellers', '/trending', '/occasions', '/gift-guide', '/search'];
    var inShop = SHOP.some(function (s) { return path === s || path.indexOf(s + '/') === 0; });
    var on = function (u) { u = (u || '').split('?')[0].replace(/\/+$/, '') || '/'; return u === '/' ? path === '/' : (path === u || path.indexOf(u + '/') === 0); };
    var items = $$('.nav .nav-i > a, .morebox a'), shopA = null, hit = 0;
    items.forEach(function (a) { var h = a.getAttribute('href'); a.classList.remove('cur'); if (h === '/shop') { shopA = a; return; } if (on(h)) { a.classList.add('cur'); hit++; } });
    if (shopA && (path === '/shop' || (!hit && inShop))) shopA.classList.add('cur');
    var more = document.querySelector('.has-more'); if (more) more.classList.toggle('active', !!more.querySelector('.morebox a.cur'));
    $$('.bottom-nav a').forEach(function (a) { var h = a.getAttribute('href') || '', m = h === '/' ? path === '/' : h === '/shop' ? inShop : h.indexOf('/account') === 0 ? path.indexOf('/account') === 0 : on(h); a.classList.toggle('cur', !!m); });
    $$('.mnav a').forEach(function (a) { a.classList.toggle('cur', on(a.getAttribute('href'))); });
  })();
  /* ---- sign-in tabs ---- */
  $$('[data-atab]').forEach(function (b) { b.addEventListener('click', function () { var k = b.getAttribute('data-atab'); $$('[data-atab]').forEach(function (x) { x.classList.toggle('on', x === b); }); $$('[data-ap]').forEach(function (p) { p.classList.toggle('on', p.getAttribute('data-ap') === k); }); }); });
  /* ---- soft cursor ring (mouse only) ---- */
  if (!reduce && matchMedia('(hover:hover) and (pointer:fine)').matches && !document.body.classList.contains('pv')) {
    var ring = document.createElement('div'); ring.className = 'cur-ring'; var dot = document.createElement('div'); dot.className = 'cur-dot'; document.body.appendChild(ring); document.body.appendChild(dot);
    var mx = -50, my = -50, rx = -50, ry = -50, run = false, shown = false;
    var tick = function () { rx += (mx - rx) * .2; ry += (my - ry) * .2; ring.style.transform = 'translate3d(' + (rx - 16) + 'px,' + (ry - 16) + 'px,0)'; if (Math.abs(mx - rx) > .3 || Math.abs(my - ry) > .3) requestAnimationFrame(tick); else run = false; };
    addEventListener('mousemove', function (e) { mx = e.clientX; my = e.clientY; dot.style.transform = 'translate3d(' + (mx - 3) + 'px,' + (my - 3) + 'px,0)'; if (!shown) { shown = true; ring.classList.add('on'); dot.classList.add('on'); rx = mx; ry = my; } if (!run) { run = true; requestAnimationFrame(tick); } }, { passive: true });
    document.addEventListener('mouseover', function (e) { ring.classList.toggle('hov', !!e.target.closest('a,button,[data-open],summary,label,input,select,textarea,.pcard')); }, { passive: true });
    document.addEventListener('mouseleave', function () { ring.classList.remove('on'); dot.classList.remove('on'); shown = false; });
  }
  /* ---- announcement + hero ---- */
  var an = $$('[data-ann] span'); if (an.length > 1) { var ai = 0; setInterval(function () { an[ai].classList.remove('on'); ai = (ai + 1) % an.length; an[ai].classList.add('on'); }, 4200); }
  var hs = $$('.hslide'), hd = $$('.hdots button'); if (hs.length > 1) { var hi = 0, ht; var go = function (n) { hs[hi].classList.remove('on'); hd[hi].classList.remove('on'); hi = (n + hs.length) % hs.length; hs[hi].classList.add('on'); hd[hi].classList.add('on'); }; hd.forEach(function (b, i) { b.addEventListener('click', function () { go(i); reset(); }); }); var reset = function () { clearInterval(ht); if (!reduce) ht = setInterval(function () { go(hi + 1); }, 6800); }; reset(); }
  /* ---- reveal, parallax, transitions ---- */
  if ('IntersectionObserver' in window) { var io = new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }); }, { threshold: .12, rootMargin: '0px 0px -6% 0px' }); $$('[data-reveal]').forEach(function (el, i) { el.style.transitionDelay = (i % 4) * 70 + 'ms'; io.observe(el); }); } else $$('[data-reveal]').forEach(function (e) { e.classList.add('in'); });
  var pars = $$('[data-par]'); if (pars.length && !reduce) { var pt = false; var parFrame = function () { var vh = innerHeight, rs = [], i, r; for (i = 0; i < pars.length; i++) rs.push(pars[i].getBoundingClientRect()); for (i = 0; i < pars.length; i++) { r = rs[i]; if (r.bottom < -100 || r.top > vh + 100) continue; pars[i].style.transform = 'translate3d(0,' + (-(r.top + r.height / 2 - vh / 2) * parseFloat(pars[i].dataset.par)).toFixed(1) + 'px,0)'; } pt = false; }; addEventListener('scroll', function () { if (!pt) { pt = true; requestAnimationFrame(parFrame); } }, { passive: true }); }
  /* ---- reels: all four play together; phones load the lighter file ---- */
  var rv = $$('.reel video');
  if (rv.length) {
    var smallR = matchMedia('(max-width:700px)').matches;
    rv.forEach(function (v) { v.muted = true; v.src = smallR ? v.dataset.sd : v.dataset.hd; });
    var rplay = function () { rv.forEach(function (v) { var p = v.play(); if (p && p.catch) p.catch(function () { }); }); }, rstop = function () { rv.forEach(function (v) { v.pause(); }); };
    if (reduce) { rv.forEach(function (v) { v.removeAttribute('autoplay'); }); }
    else if ('IntersectionObserver' in window) { new IntersectionObserver(function (es) { if (es[es.length - 1].isIntersecting) rplay(); else rstop(); }, { threshold: .1 }).observe(rv[0].parentNode); }
    else rplay();
    ['touchstart', 'click', 'scroll'].forEach(function (ev) { addEventListener(ev, function once() { removeEventListener(ev, once); if (!reduce && rv[0].paused && rv[0].getBoundingClientRect().top < innerHeight) rplay(); }, { passive: true }); });
  }
  /* ---- rails: round arrows instead of an old-style scrollbar ---- */
  $$('.hscroll').forEach(function (rail) {
    var par = rail.parentNode; if (getComputedStyle(par).position === 'static') par.style.position = 'relative';
    var mk = function (dir) { var b = document.createElement('button'); b.type = 'button'; b.className = 'hs-btn ' + (dir < 0 ? 'prev' : 'next'); b.setAttribute('aria-label', dir < 0 ? 'Previous' : 'Next'); b.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + (dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7') + '"/></svg>'; b.addEventListener('click', function () { rail.scrollBy({ left: dir * rail.clientWidth * .85, behavior: 'smooth' }); }); par.appendChild(b); return b; };
    var pb = mk(-1), nb = mk(1), upd = function () { pb.hidden = rail.scrollLeft < 8; nb.hidden = rail.scrollLeft + rail.clientWidth > rail.scrollWidth - 8; };
    rail.addEventListener('scroll', upd, { passive: true }); addEventListener('resize', upd); upd();
  });
  /* ---- header "More" menu (tap on touch screens) ---- */
  var mb = document.querySelector('.morebtn'); if (mb) { mb.addEventListener('click', function (e) { e.stopPropagation(); var o = mb.parentNode.classList.toggle('open'); mb.setAttribute('aria-expanded', o); }); document.addEventListener('click', function () { mb.parentNode.classList.remove('open'); mb.setAttribute('aria-expanded', 'false'); }); }
  /* Native snap tracks handle touch, arrows, keyboard and thumbnails. */
  function setupPhotos(box) {
    const track=$('[data-track]',box), frames=Array.from(track.children);
    const thumbs=$$('[data-thumb]',box);
    const full=$('[data-fs]',box);
    const total=frames.length, isCard=box.classList.contains('pimg');
    let current=0, pending, hoverTimer;
    if(full) full.addEventListener('click',()=>{
      const image=$('img',frames[current]);
      if(image) openLb(image.dataset.full||image.src);
    });
    if(total<2) return;
    box.classList.add('has-photos');
    const badge=document.createElement('span');
    badge.className='photo-index';
    ($('.photo-stage',box)||box).append(badge);
    function sync(){
      const index=Math.max(0,Math.min(total-1,Math.round(track.scrollLeft/Math.max(1,track.clientWidth))));
      current=index;
      badge.textContent=(current+1)+' / '+total;
      frames.forEach((el,i)=>{
        el.classList.toggle('on',i===index);
        if(i!==index && $('video',el)) $('video',el).pause();
      });
      thumbs.forEach((el,i)=>{
        el.classList.toggle('on',i===index);
        el.setAttribute('aria-current',String(i===index));
      });
      if(full) full.hidden=!!$('video',frames[index]);
    }
    function go(n){
      const next=(n+total)%total;
      track.scrollTo({left:next*track.clientWidth,behavior:reduce?'instant':'smooth'});
    }
    function stop(){clearInterval(hoverTimer);}
    [-1,1].forEach(dir=>{
      const b=document.createElement('button');
      b.type='button'; b.className='photo-arrow '+(dir===1?'forward':'back');
      b.setAttribute('aria-label',dir===1?'Next photo':'Previous photo');
      b.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
      b.addEventListener('click',()=>{stop();go(current+dir)});
      ($('.photo-stage',box)||box).append(b);
    });
    thumbs.forEach((el,i)=>el.addEventListener('click',()=>go(i)));
    box.addEventListener('keydown',e=>{
      if(e.target.tagName==='VIDEO'||!['ArrowRight','ArrowLeft'].includes(e.key))return;
      e.preventDefault(); stop();go(current+(e.key==='ArrowRight'?1:-1));
    });
    track.addEventListener('scroll',()=>{cancelAnimationFrame(pending);pending=requestAnimationFrame(sync)},{passive:true});
    if(isCard && !reduce && matchMedia('(hover:hover) and (pointer:fine)').matches){
      box.addEventListener('mouseenter',()=>{stop();hoverTimer=setInterval(()=>{
        if(!box.isConnected || document.hidden || !box.matches(':hover')) return stop();
        go(current+1);
      },1800)});
      box.addEventListener('mouseleave',stop);
      box.addEventListener('pointerdown',stop);
      box.addEventListener('focusin',stop);
    }
    sync();
  }
  $$('[data-photos]').forEach(setupPhotos);
  function quickPhotos(btn,modal){
    const article=btn.closest('.pcard');
    if(!article) return;
    const source=$('[data-track]',article), primary=$('.qvg > img',modal);
    if(!source||!primary||source.children.length<2) return;
    const box=document.createElement('section'), row=document.createElement('div');
    box.className='quick-photos';box.dataset.photos='';row.className='photo-track'; row.dataset.track='';
    Array.from(source.children).forEach(img=>row.append(img.cloneNode(true)));
    box.append(row);primary.replaceWith(box);setupPhotos(box);
  }
  function openLb(src) { var lb = $('#lb'); if (!lb) return; $('img', lb).src = src; lb.hidden = false; }
  var lbc = $('[data-lbclose]'); if (lbc) lbc.addEventListener('click', function () { $('#lb').hidden = true; }); var lb = $('#lb'); if (lb) lb.addEventListener('click', function (e) { if (e.target === lb) lb.hidden = true; });
  var qm = $('[data-qm]'), qp = $('[data-qp]'), qi = $('[data-qty]'); if (qm) { qm.addEventListener('click', function () { qi.value = Math.max(1, +qi.value - 1); }); qp.addEventListener('click', function () { qi.value = Math.min(10, +qi.value + 1); }); }
  var vs = $('[data-var]'); if (vs && $('#pprice')) vs.addEventListener('change', function () { var o = vs.options[vs.selectedIndex]; if (o && o.dataset.price) $('#pprice').textContent = o.dataset.price; });
  var sh = $('[data-share]'); if (sh) sh.addEventListener('click', function () { var d = { title: sh.dataset.title, url: location.href.split('?')[0] }; if (navigator.share) navigator.share(d).catch(function () { }); else if (navigator.clipboard) navigator.clipboard.writeText(d.url).then(function () { toast('Link copied'); }); });
  /* ---- misc forms ---- */
  $$('[data-autosubmit]').forEach(function (s) { s.addEventListener('change', function () { s.form.submit(); }); });
  var pb = $('#placeBtn'); if (pb) { var upd = function () { var r = $('input[name=method]:checked'); pb.disabled = !r; pb.textContent = !r ? 'Place order' : r.value === 'razorpay' ? 'Continue to secure payment' : r.value === 'whatsapp' ? 'Review WhatsApp order' : 'Place order (Cash on Delivery)'; }; $$('input[name=method]').forEach(function (r) { r.addEventListener('change', upd); }); upd();
    $$('[data-addr]').forEach(function (b) { b.addEventListener('click', function () { var a = JSON.parse(b.dataset.addr), f = $('#coform'); ['line1', 'line2', 'landmark', 'city', 'pincode'].forEach(function (k) { if (f[k]) f[k].value = a[k] || ''; }); if (f.state) f.state.value = a.state; if (a.name) f.name.value = a.name; if (a.phone) f.phone.value = String(a.phone).replace(/^\+91/, ''); }); });
    var ph = $('#coform [name=phone]'); if (ph) ph.addEventListener('input', function () { ph.value = ph.value.replace(/\D/g, '').slice(-10); }); }
  $$('[data-unit]').forEach(function (b) { b.addEventListener('click', function () { var mm = b.dataset.unit === 'mm'; $$('[data-unit]').forEach(function (x) { x.classList.toggle('on', x === b); }); $$('[data-cm]').forEach(function (el) { var v = el.dataset.cm; el.textContent = mm ? v.split('–').map(function (n) { return Math.round(parseFloat(n) * 10); }).join('–') + ' mm' : v + ' cm'; }); }); });
  /* ---- cookie consent ---- */
  var ck = $('#cookie'), store; try { store = JSON.parse(localStorage.getItem('vs_consent') || 'null'); } catch (e) { }
  function loadTrackers(c) { if (c.an && body.dataset.ga && !window.__ga) { window.__ga = 1; var s = document.createElement('script'); s.async = 1; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(body.dataset.ga); document.head.appendChild(s); window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); }; gtag('js', new Date()); gtag('config', body.dataset.ga); }
    if (c.mk && body.dataset.px && !window.fbq) { !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js'); fbq('init', body.dataset.px); fbq('track', 'PageView'); } }
  function saveC(c) { localStorage.setItem('vs_consent', JSON.stringify(c)); ck.hidden = true; loadTrackers(c); }
  if (store) loadTrackers(store); else if (ck) ck.hidden = false;
  if (ck) { ck.addEventListener('click', function (e) { var b = e.target.closest('[data-ck]'); if (!b) return; var k = b.dataset.ck; if (k === 'all') saveC({ an: 1, mk: 1 }); else if (k === 'none') saveC({ an: 0, mk: 0 }); else if (k === 'custom') { $('.cookie-prefs', ck).hidden = false; $('[data-ck=save]', ck).hidden = false; b.hidden = true; } else if (k === 'save') saveC({ an: $('#ck-an').checked ? 1 : 0, mk: $('#ck-mk').checked ? 1 : 0 }); });
    $$('[data-cookie-open]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); ck.hidden = false; $('.cookie-prefs', ck).hidden = false; $('[data-ck=save]', ck).hidden = false; $('[data-ck=custom]', ck).hidden = true; if (store) { $('#ck-an').checked = !!store.an; $('#ck-mk').checked = !!store.mk; } }); }); }
  var pop = $('[data-popup]'); if (pop && !localStorage.getItem('vs_popup')) setTimeout(function () { pop.classList.add('open'); body.classList.add('lock'); localStorage.setItem('vs_popup', '1'); }, 7000);
})();
;document.querySelectorAll(".account-trigger").forEach(b=>b.onclick=()=>{const open=b.parentElement.toggleAttribute("open");b.setAttribute("aria-expanded",String(open));b.querySelector("span").textContent=open?"Close ×":"Menu ⌄";});


