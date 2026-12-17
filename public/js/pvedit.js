/* Click-to-edit layer: only loaded inside the admin preview (?__pv=...). Hover shows what a part is; click opens its editor. */
(function () {
  var mode = 'edit', tok = new URLSearchParams(location.search).get('__pv');
  var st = document.createElement('style');
  st.textContent = '.pv-hl{outline:2px dashed #d4a63a!important;outline-offset:-3px;cursor:pointer!important}#pv-chip{position:fixed;z-index:2147483000;background:#0a1544;color:#fff;font:600 12px/1.2 system-ui,sans-serif;padding:7px 11px;border-radius:9px;pointer-events:none;box-shadow:0 8px 22px rgba(0,0,0,.35);border:1px solid #d4a63a;max-width:260px;display:none}#pv-chip b{color:#f3dc8e}body.pv *{cursor:inherit}';
  document.head.appendChild(st);
  var chip = document.createElement('div'); chip.id = 'pv-chip'; document.body.appendChild(chip);
  var last = null;
  function find(el) {
    var n = el;
    while (n && n !== document.body) {
      if (n.getAttribute && n.getAttribute('data-edit')) return { el: n, url: n.getAttribute('data-edit'), label: n.getAttribute('data-edit-label') || 'this part' };
      if (n.parentNode && n.parentNode.id === 'main') {
        var p = n.previousElementSibling; if (p && /^hs\d+$/.test(p.id)) return { el: n, url: '/admin/r/home/' + p.id.slice(2), label: 'Homepage section' };
      }
      n = n.parentNode;
    }
    return null;
  }
  function clear() { if (last) last.classList.remove('pv-hl'); last = null; chip.style.display = 'none'; }
  document.addEventListener('mouseover', function (e) {
    if (mode !== 'edit') { clear(); return; }
    var f = find(e.target); if (!f) { clear(); return; }
    if (last !== f.el) { clear(); last = f.el; last.classList.add('pv-hl'); }
    chip.innerHTML = '\u270E Edit: <b>' + f.label.replace(/</g, '&lt;') + '</b>'; chip.style.display = 'block';
  }, true);
  document.addEventListener('mousemove', function (e) { chip.style.left = Math.min(innerWidth - 270, e.clientX + 14) + 'px'; chip.style.top = (e.clientY + 16) + 'px'; }, { passive: true });
  document.addEventListener('mouseleave', clear);
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (mode === 'edit') {
      var f = find(e.target); e.preventDefault(); e.stopPropagation();
      if (f) parent.postMessage({ vsedit: f.url, label: f.label }, '*'); else parent.postMessage({ vsnone: 1 }, '*');
      return;
    }
    if (a) { var h = a.getAttribute('href'); if (h && h.charAt(0) === '/') { e.preventDefault(); if (tok) location.href = h + (h.indexOf('?') > -1 ? '&' : '?') + '__pv=' + tok; else parent.postMessage({ vsnav: h }, '*'); } }
  }, true);
  document.addEventListener('submit', function (e) { e.preventDefault(); }, true);
  addEventListener('message', function (e) { if (e.data && e.data.vsmode) { mode = e.data.vsmode; clear(); document.body.style.cursor = mode === 'edit' ? 'pointer' : ''; } });
  parent.postMessage({ vspath: window.__PATH || location.pathname }, '*');
})();
