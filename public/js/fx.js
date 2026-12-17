/* VELVIQSTONE background + scroll effects.
   Light by design: one passive scroll listener, one requestAnimationFrame per scroll frame, transform-only writes.
   Gems float with CSS animations (GPU), silk is a looping <video>. No canvas, no per-frame drawing. */
(function () {
  var doc = document.documentElement;
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var save = !!(navigator.connection && navigator.connection.saveData);
  var root = document.getElementById('bgfx'), bar = document.getElementById('sprog'), hdr = document.getElementById('hdr');
  var vid = root && root.querySelector('video'), vwrap = root && root.querySelector('.bgvid');
  var fx = !!root && root.dataset.fx === '1' && !reduce;
  var H = innerHeight, max = 1, queued = false, stuck = false;

  function paint() {
    queued = false;
    var sy = window.pageYOffset || 0;
    if (bar) bar.style.transform = 'scaleX(' + Math.min(1, sy / max).toFixed(4) + ')';
    if (hdr) { var s = sy > 8; if (s !== stuck) { stuck = s; hdr.classList.toggle('stuck', s); } }
    if (vwrap && fx) vwrap.style.transform = 'translate3d(0,' + Math.max(-H * .035, -sy * .03).toFixed(1) + 'px,0)';
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(paint); } }
  function measure() { H = innerHeight; max = Math.max(1, doc.scrollHeight - H); queue(); }
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', measure); addEventListener('load', measure);
  if (window.ResizeObserver) new ResizeObserver(measure).observe(document.body);
  measure();

  /* hero video: phones get the smaller file; pauses when hidden/off-screen, still image when motion is reduced */
  var hv = document.querySelector('.herovid video');
  if (hv) {
    var small = matchMedia('(max-width:800px)').matches; hv.src = small ? hv.dataset.sd : hv.dataset.hd;
    if (reduce || save) { hv.removeAttribute('autoplay'); hv.preload = 'none'; }
    else {
      var hp = function () { var p = hv.play(); if (p && p.catch) p.catch(function () { }); }; hp();
      document.addEventListener('visibilitychange', function () { if (document.hidden) hv.pause(); else hp(); });
      if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { if (es[es.length - 1].isIntersecting) hp(); else hv.pause(); }).observe(hv);
    }
  }
  if (vid) {
    if (reduce || save) { vid.removeAttribute('autoplay'); vid.pause(); }
    else {
      var play = function () { var p = vid.play(); if (p && p.catch) p.catch(function () { }); };
      play();
      document.addEventListener('visibilitychange', function () { if (document.hidden) vid.pause(); else play(); });
    }
  }
})();
