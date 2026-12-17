(function () {
  var cd = document.getElementById('cd');
  if (cd) { var s = document.createElement('script'); s.src = '/vendor/chart.js'; s.onload = function () {
    var d = JSON.parse(cd.textContent), gold = '#d4a63a', navy = '#0a1860', pal = [navy, gold, '#4a63d8', '#c2185b', '#1d9f55', '#8a6414', '#6d3fb3', '#2a9d8f'];
    function mk(id, cfg) { var el = document.getElementById(id); if (el) new Chart(el, cfg); }
    var lbl = d.days.map(function (x) { return x.slice(5); });
    mk('c-rev', { type: 'line', data: { labels: lbl, datasets: [{ label: 'Revenue ₹', data: d.rev, borderColor: navy, backgroundColor: 'rgba(212,166,58,.25)', fill: true, tension: .3 }] }, options: { plugins: { legend: { display: false } } } });
    mk('c-ord', { type: 'bar', data: { labels: lbl, datasets: [{ label: 'Orders', data: d.ord, backgroundColor: gold }, { label: 'Page views', data: d.views, type: 'line', borderColor: navy, yAxisID: 'y2' }] }, options: { scales: { y2: { position: 'right', grid: { drawOnChartArea: false } } } } });
    var ks = Object.keys(d.status); mk('c-status', { type: 'doughnut', data: { labels: ks, datasets: [{ data: ks.map(function (k) { return d.status[k]; }), backgroundColor: pal }] } });
    mk('c-top', { type: 'bar', data: { labels: d.top.map(function (t) { return t[0]; }), datasets: [{ data: d.top.map(function (t) { return t[1]; }), backgroundColor: navy }] }, options: { indexAxis: 'y', plugins: { legend: { display: false } } } });
    mk('c-cat', { type: 'pie', data: { labels: d.cat.map(function (t) { return t[0]; }), datasets: [{ data: d.cat.map(function (t) { return t[1]; }), backgroundColor: pal }] } });
    var pk = Object.keys(d.pay); mk('c-pay', { type: 'doughnut', data: { labels: pk, datasets: [{ data: pk.map(function (k) { return d.pay[k]; }), backgroundColor: pal }] } });
    var ck = Object.keys(d.chan); mk('c-chan', { type: 'doughnut', data: { labels: ck, datasets: [{ data: ck.map(function (k) { return d.chan[k]; }), backgroundColor: pal }] } });
    mk('c-state', { type: 'bar', data: { labels: d.state.map(function (t) { return t[0]; }), datasets: [{ data: d.state.map(function (t) { return t[1]; }), backgroundColor: gold }] }, options: { plugins: { legend: { display: false } } } });
  }; document.head.appendChild(s); }
  var all = document.querySelector('[data-all]'); if (all) all.addEventListener('change', function () { document.querySelectorAll('input[name=ids]').forEach(function (c) { c.checked = all.checked; }); });
  var mrp = document.querySelector('[data-mrp]'), pr = document.querySelector('[data-price]'), dp = document.getElementById('dpct');
  function pc() { if (!mrp || !dp) return; var m = +mrp.value, p = +pr.value; dp.value = m > p && p > 0 ? Math.round((m - p) * 100 / m) + '% OFF' : '—'; } if (mrp) { mrp.addEventListener('input', pc); pr.addEventListener('input', pc); }
  var fi = document.querySelector('[data-preview]'); if (fi) fi.addEventListener('change', function () { var box = document.getElementById('prev'); box.innerHTML = ''; Array.prototype.forEach.call(fi.files, function (f) { var im = document.createElement('img'); im.className = 'thumb'; im.src = URL.createObjectURL(f); box.appendChild(im); }); });
})();
/* ---- Website Editor: live preview, admin search, jump-to-field ---- */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }

  /* jump straight to a field (#f-name) and highlight it */
  function jump() {
    var h = location.hash; if (h.indexOf('#f-') !== 0) return;
    var el = document.getElementById(h.slice(1)); if (!el) return;
    el.scrollIntoView({ block: 'center' }); el.classList.add('hl');
    var i = $('input:not([type=hidden]):not([type=file]),textarea,select', el); if (i && i.type !== 'color') { try { i.focus({ preventScroll: true }); } catch (e) { } }
    setTimeout(function () { el.classList.remove('hl'); }, 3200);
  }
  jump(); addEventListener('hashchange', jump);

  /* click-to-edit: the preview tells us which part was clicked */
  var formDirty = false;
  function toast(t) { var n = document.getElementById('vstoast'); if (!n) { n = document.createElement('div'); n.id = 'vstoast'; n.className = 'vstoast'; document.body.appendChild(n); } n.textContent = t; n.classList.add('on'); clearTimeout(n._t); n._t = setTimeout(function () { n.classList.remove('on'); }, 2600); }
  function openEdit(url, label) {
    if (formDirty && !confirm('Open the editor for "' + (label || 'this part') + '"?\nChanges you have not saved on this page will be lost.')) return;
    if (window.parent !== window && parent.go) parent.go(url); else location.href = url;
  }
  addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.vsedit) openEdit(d.vsedit, d.label);
    else if (d.vsnone) toast('Nothing to edit on that spot. Tap a text, picture, section, product, menu or the footer.');
    else if (d.vsnav && window.__vnav) window.__vnav(d.vsnav);
    else if (d.vspath) { var vs = document.getElementById('vpage'); if (vs) { for (var i = 0; i < vs.options.length; i++) if (vs.options[i].value === d.vspath) vs.selectedIndex = i; } }
  });

  /* admin-wide search (Ctrl+K or /) */
  var q = $('#asrq'), box = $('#asrr');
  if (q && box) {
    var items = [], sel = -1, t, seq = 0;
    var render = function () {
      box.innerHTML = items.length ? items.map(function (i, n) { return '<a href="' + esc(i.u) + '" class="' + (n === sel ? 'on' : '') + '"><b>' + esc(i.t) + '</b><small>' + esc(i.s || '') + '</small></a>'; }).join('') : '<p class="muted">Nothing found. Try another word (English or Hinglish).</p>';
      box.hidden = false;
    };
    var go = function () {
      var my = ++seq;
      fetch('/admin/api/search?q=' + encodeURIComponent(q.value.trim()), { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (j) { if (my !== seq) return; items = j.items || []; sel = items.length ? 0 : -1; render(); }).catch(function () { });
    };
    q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(go, 120); });
    q.addEventListener('focus', go);
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
      else if (e.key === 'Enter') { if (items[sel]) location.href = items[sel].u; e.preventDefault(); }
      else if (e.key === 'Escape') { box.hidden = true; q.blur(); }
    });
    document.addEventListener('keydown', function (e) {
      var tag = (document.activeElement || {}).tagName || '';
      if (((e.ctrlKey || e.metaKey) && (e.key || '').toLowerCase() === 'k') || (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag))) { e.preventDefault(); q.focus(); q.select(); }
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('#asr')) box.hidden = true; });
  }

  /* live preview beside the editor */
  var sp = $('.split[data-pv-kind]'), form = sp && $('form.form', sp);
  if (sp && form) {
    var editMode = true, A = $('#pvA'), B = $('#pvB'), stat = $('#pvstat'), frame = $('#pvframe'), cur = A, nxt = B, timer, n = 0, loaded = false, off = false;
    try { off = localStorage.getItem('vs_pv_off') === '1'; } catch (e) { }
    var say = function (m) { if (stat) stat.textContent = m; };
    var ser = function () {
      var p = new URLSearchParams(); new FormData(form).forEach(function (v, k) { if (typeof v === 'string') p.append(k, v); });
      p.append('_pv_kind', sp.dataset.pvKind); p.append('_pv_key', sp.dataset.pvKey); p.append('_pv_id', sp.dataset.pvId || '0'); return p.toString();
    };
    var show = function (url) {
      var f = nxt, y = 0; try { y = cur.contentWindow.pageYOffset || 0; } catch (e) { }
      f.onload = function () {
        f.onload = null;
        try { if (loaded && y) f.contentWindow.scrollTo({ top: y, behavior: 'instant' }); } catch (e) { }
        loaded = true; f.classList.add('on'); cur.classList.remove('on'); var o = cur; cur = f; nxt = o; say('Preview updated'); try { f.contentWindow.postMessage({ vsmode: editMode ? 'edit' : 'browse' }, '*'); } catch (e) { }
      };
      f.src = url;
    };
    var push = function () {
      if (sp.classList.contains('nopv')) return; var my = ++n; say('Updating…');
      fetch('/admin/preview/draft', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: ser() })
        .then(function (r) { return r.json(); }).then(function (j) { if (my !== n) return; if (!j.ok) { say(j.error || 'Preview not available for this item'); return; } show(j.url); })
        .catch(function () { say('Preview could not load'); });
    };
    var later = function () { clearTimeout(timer); timer = setTimeout(push, 700); };
    form.addEventListener('input', function () { formDirty = true; }); form.addEventListener('change', function () { formDirty = true; });
    form.addEventListener('input', later); form.addEventListener('change', later);
    $('#pvrefresh').addEventListener('click', push);
    var tg = document.createElement('button'); tg.type = 'button'; tg.className = 'btn pvtoggle'; tg.textContent = 'Show preview'; document.body.appendChild(tg);
    var hidePv = function (h) { sp.classList.toggle('nopv', h); document.body.classList.toggle('pv-hidden', h); try { localStorage.setItem('vs_pv_off', h ? '1' : '0'); } catch (e) { } if (!h) push(); };
    $('#pvhide').addEventListener('click', function () { hidePv(true); });
    tg.addEventListener('click', function () { if (sp.classList.contains('nopv')) hidePv(false); else sp.classList.toggle('pv-open'); });
    var mb = $('#pvmode'); if (mb) mb.addEventListener('click', function () { editMode = !editMode; mb.classList.toggle('on', editMode); mb.textContent = editMode ? 'Click to edit: ON' : 'Click to edit: OFF'; try { cur.contentWindow.postMessage({ vsmode: editMode ? 'edit' : 'browse' }, '*'); } catch (e) { } });
    Array.prototype.forEach.call(document.querySelectorAll('.pvdev button'), function (b) { b.addEventListener('click', function () { Array.prototype.forEach.call(document.querySelectorAll('.pvdev button'), function (x) { x.classList.toggle('on', x === b); }); frame.style.setProperty('--w', b.dataset.dev); }); });
    if (off) { sp.classList.add('nopv'); document.body.classList.add('pv-hidden'); } else push();
  }

  /* visual editor: whole website in a frame, tap anything to edit it */
  var ve = $('#vedit');
  if (ve) {
    var vmode = true, tok = ve.dataset.tok, vsel = $('#vpage');
    window.__vnav = function (p) { vload(p); var o = vsel.querySelector('option[value="' + p.split('?')[0] + '"]'); if (o) vsel.value = o.value; };
    var vload = function (p) { ve.src = p + (p.indexOf('?') > -1 ? '&' : '?') + '__pv=' + tok; };
    var vsend = function () { try { ve.contentWindow.postMessage({ vsmode: vmode ? 'edit' : 'browse' }, '*'); } catch (e) { } };
    ve.addEventListener('load', vsend);
    vsel.addEventListener('change', function () { vload(vsel.value); });
    $('#vmode').addEventListener('click', function () { vmode = !vmode; this.classList.toggle('on', vmode); this.textContent = vmode ? 'Click to edit: ON' : 'Browse the site'; vsend(); });
    Array.prototype.forEach.call(document.querySelectorAll('.vdev button'), function (b) { b.addEventListener('click', function () { Array.prototype.forEach.call(document.querySelectorAll('.vdev button'), function (x) { x.classList.toggle('on', x === b); }); $('#vframe').style.setProperty('--w', b.dataset.dev); }); });
  }
})();
