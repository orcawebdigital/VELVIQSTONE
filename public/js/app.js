(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var csrf = ($('meta[name=csrf]') || {}).content, body = document.body, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }
  function api(url, data, method) { return fetch(url, { method: method || (data ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: data ? JSON.stringify(data) : undefined, credentials: 'same-origin' }).then(function (r) { return r.json().then(function (j) { j._ok = r.ok; return j; }); }); }
  var tt; function toast(m, err) { var t = $('#toast'); t.textContent = m; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(tt); tt = setTimeout(function () { t.className = 'toast'; }, 3200); }
  /* ---- drawers ---- */
  var openEl = null;
  function openD(el, focus) { closeAll(); el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); body.classList.add('lock'); openEl = el; if (focus) setTimeout(function () { focus.focus(); }, 300); }
  function closeAll() { $$('.drawer.open,.searchbox.open,.modal.open,.filters.open').forEach(function (e) { e.classList.remove('open'); e.setAttribute('aria-hidden', 'true'); }); body.classList.remove('lock'); openEl = null; }
  document.addEventListener('click', function (e) {
    var o = e.target.closest('[data-open]');
    if (o) { var k = o.dataset.open; if (k === 'cart') { openD($('#drawer-cart')); loadCart(); } else if (k === 'menu') openD($('#drawer-menu')); else if (k === 'search') openD($('#searchbox'), $('#sq')); else if (k === 'filters') openD($('#filters')); return; }
    if (e.target.closest('[data-close]') || e.target.classList.contains('modal')) { closeAll(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeAll(); var lb = $('#lb'); if (lb) lb.hidden = true; } });
  /* ---- cart ---- */
  function setCount(n) { $$('[data-cartcount]').forEach(function (b) { b.textContent = n; b.hidden = !n; }); }
  function render(j) { setCount(j.count); var d = $('#drawer-body'); if (d && j.html != null) d.innerHTML = j.html; var p = $('#cartpage'); if (p && j.html != null) p.innerHTML = j.html; }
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
  document.addEventListener('submit', function (e) { var f = e.target.closest('[data-coupon]'); if (!f) return; e.preventDefault(); var btn = $('button', f), code = f.code.value; api('/api/cart/coupon', { code: btn.textContent.trim() === 'Remove' ? '' : code }).then(function (j) { render(j); if (j.error) toast(j.error, true); else if (j.ok) toast(j.ok); }); });
  /* ---- wishlist ---- */
  function mark(ids) { $$('[data-wish]').forEach(function (b) { b.classList.toggle('on', ids.indexOf(+b.dataset.wish) > -1); }); }
  api('/api/wishlist/ids').then(function (j) { if (j.ids) mark(j.ids); });
  document.addEventListener('click', function (e) { var w = e.target.closest('[data-wish]'); if (!w) return; e.preventDefault(); api('/api/wishlist', { pid: +w.dataset.wish }).then(function (j) { $$('[data-wish="' + w.dataset.wish + '"]').forEach(function (b) { b.classList.toggle('on', j.on); }); $$('[data-wishcount]').forEach(function (b) { b.textContent = j.count; b.hidden = !j.count; }); toast(j.on ? 'Saved to wishlist' : 'Removed from wishlist'); }); });
  /* ---- quick view ---- */
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-qv]'); if (!b) return; api('/api/product/' + b.dataset.qv).then(function (p) { if (!p.name) return; var m = $('#qv');
    $('#qv-body').innerHTML = '<button class="ico x" data-close aria-label="Close" style="position:absolute;right:8px;top:8px;z-index:3;background:#fff"><svg class="ic"><use href="#i-close"/></svg></button><div class="qvg" data-pform><img src="' + esc(p.img) + '" alt="' + esc(p.name) + '"><div><h3 class="h4">' + esc(p.name) + '</h3><div class="pricebox"><b style="font-size:1.6rem">' + esc(p.price) + '</b>' + (p.mrp ? '<s>' + esc(p.mrp) + '</s><em>' + p.pct + '% OFF</em>' : '') + '</div><p>' + esc(p.short || '') + '</p>' +
      (p.variants.length ? '<select data-var><option value="">Choose option</option>' + p.variants.map(function (v) { return '<option value="' + v.id + '">' + esc(v.label) + '</option>'; }).join('') + '</select>' : '') +
      (p.soldOut ? '<b>Sold out</b>' : '<button class="btn" data-add="' + p.id + '">Add to bag</button>') + '<a class="btn ghost dk" href="/product/' + esc(p.slug) + '">View full details</a></div></div>'; m.classList.add('open'); body.classList.add('lock'); }); });
  /* ---- search suggestions ---- */
  var st, sq = $('#sq'); if (sq) sq.addEventListener('input', function () { clearTimeout(st); var v = sq.value.trim(); st = setTimeout(function () { var r = $('#sres'); if (v.length < 2) { r.innerHTML = ''; return; } api('/api/search?q=' + encodeURIComponent(v)).then(function (j) { r.innerHTML = j.cats.map(function (c) { return '<a href="' + esc(c.href) + '"><b style="margin:0">' + esc(c.name) + '</b></a>'; }).join('') + j.products.map(function (p) { return '<a href="' + esc(p.href) + '"><img src="' + esc(p.img) + '" alt=""><span>' + esc(p.name) + '</span><b>' + esc(p.price) + '</b></a>'; }).join('') || '<p class="muted">No matches yet. Press Enter to search.</p>'; }); }, 220); });
  /* ---- content pages: "On this page" menu ---- */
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
  /* ---- product gallery ---- */
  var slides = $$('.gslide'), thumbs = $$('[data-thumb]');
  thumbs.forEach(function (t) { t.addEventListener('click', function () { var i = +t.dataset.thumb; slides.forEach(function (s, k) { s.classList.toggle('on', k === i); }); thumbs.forEach(function (b) { b.classList.toggle('on', b === t); }); }); });
  slides.forEach(function (s) { var im = $('img', s); if (!im) return; s.addEventListener('mousemove', function (e) { if (innerWidth < 900) return; var r = s.getBoundingClientRect(); im.style.transformOrigin = ((e.clientX - r.left) / r.width * 100) + '% ' + ((e.clientY - r.top) / r.height * 100) + '%'; im.style.transform = 'scale(1.9)'; }); s.addEventListener('mouseleave', function () { im.style.transform = ''; }); s.addEventListener('click', function () { openLb(im.dataset.full || im.src); }); });
  function openLb(src) { var lb = $('#lb'); if (!lb) return; $('img', lb).src = src; lb.hidden = false; }
  var fs = $('[data-fs]'); if (fs) fs.addEventListener('click', function () { var on = $('.gslide.on img'); if (on) openLb(on.dataset.full || on.src); });
  var lbc = $('[data-lbclose]'); if (lbc) lbc.addEventListener('click', function () { $('#lb').hidden = true; }); var lb = $('#lb'); if (lb) lb.addEventListener('click', function (e) { if (e.target === lb) lb.hidden = true; });
  var qm = $('[data-qm]'), qp = $('[data-qp]'), qi = $('[data-qty]'); if (qm) { qm.addEventListener('click', function () { qi.value = Math.max(1, +qi.value - 1); }); qp.addEventListener('click', function () { qi.value = Math.min(10, +qi.value + 1); }); }
  var vs = $('[data-var]'); if (vs && $('#pprice')) vs.addEventListener('change', function () { var o = vs.options[vs.selectedIndex]; if (o && o.dataset.price) $('#pprice').textContent = o.dataset.price; });
  var sh = $('[data-share]'); if (sh) sh.addEventListener('click', function () { var d = { title: sh.dataset.title, url: location.href.split('?')[0] }; if (navigator.share) navigator.share(d).catch(function () { }); else if (navigator.clipboard) navigator.clipboard.writeText(d.url).then(function () { toast('Link copied'); }); });
  /* ---- misc forms ---- */
  $$('[data-autosubmit]').forEach(function (s) { s.addEventListener('change', function () { s.form.submit(); }); });
  var pb = $('#placeBtn'); if (pb) { var upd = function () { var r = $('input[name=method]:checked'); pb.disabled = !r; pb.textContent = !r ? 'Place order' : r.value === 'razorpay' ? 'Continue to secure payment' : r.value === 'whatsapp' ? 'Save order & review WhatsApp message' : 'Place order (Cash on Delivery)'; }; $$('input[name=method]').forEach(function (r) { r.addEventListener('change', upd); }); upd();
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
