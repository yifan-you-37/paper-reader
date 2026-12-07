// Full-screen figure viewer for the reader: one figure at a time over the page, with its caption.
// Zoom with the wheel, pinch or + / −; drag to pan; double-click for fit ↔ 100 %; ← / → for the
// previous / next figure; c hides the caption; Esc closes.
// PRLightbox.open(items, index): items are { src(), cap, label, name } (src() gives the current image address).
(() => {
  const $ = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  let ui = null, items = [], idx = 0, z = 1, fitZ = 1, tx = 0, ty = 0, natW = 0, natH = 0, capHidden = false;

  function build() {
    const ov = $('div', 'lb'); ov.tabIndex = -1; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Figure viewer');
    const stage = $('div', 'lb-stage'), img = $('img', 'lb-img'); img.draggable = false; img.alt = '';
    const msg = $('div', 'lb-msg');
    stage.append(img, msg);
    const top = $('div', 'lb-top');
    const count = $('span', 'lb-count');
    const btn = (t, tip, f) => { const b = $('button', 'lb-btn', t); b.title = tip; b.onclick = e => { e.stopPropagation(); f(); }; return b; };
    const zoomTxt = $('span', 'lb-zoom');
    top.append(count, $('span', 'lb-gap'),
      btn('−', 'Zoom out (−)', () => zoomBy(1 / 1.25)), zoomTxt, btn('+', 'Zoom in (+)', () => zoomBy(1.25)),
      btn('Fit', 'Fit to screen (0)', fit), btn('1:1', 'Actual size (1)', () => setZoom(1)),
      btn('Caption', 'Show / hide the caption (c)', toggleCap),
      btn('⤓', 'Download the image', download), btn('↗', 'Open the image in a new tab', () => window.open(cur().src(), '_blank')),
      btn('⛶', 'Full screen (f)', fullscreen), btn('✕', 'Close (Esc)', close));
    const prev = btn('‹', 'Previous figure (←)', () => go(-1)); prev.classList.add('lb-prev');
    const next = btn('›', 'Next figure (→)', () => go(1)); next.classList.add('lb-next');
    const cap = $('div', 'lb-cap');
    ov.append(stage, top, prev, next, cap);
    document.body.append(ov);
    ui = { ov, stage, img, msg, count, zoomTxt, prev, next, cap };

    // wheel: zoom at the pointer
    stage.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY); }, { passive: false });
    // drag to pan; two fingers to pinch
    const pts = new Map(); let last = null, pinch = null, moved = false;
    stage.addEventListener('pointerdown', e => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = [e.clientX, e.clientY]; moved = false; if (pts.size === 2) pinch = spread(); });
    stage.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2 && pinch) { const s = spread(); zoomAt(s.d / pinch.d, s.x, s.y); pinch = s; moved = true; return; }
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      tx += dx; ty += dy; last = [e.clientX, e.clientY]; paint();
    });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (pts.size === 1) last = [...pts.values()][0]; };
    stage.addEventListener('pointerup', e => { up(e); if (!moved && e.target === stage) close(); });   // a click on the dark area closes
    stage.addEventListener('pointercancel', up);
    function spread() { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; }
    stage.addEventListener('dblclick', e => { if (Math.abs(z - fitZ) < 0.01) zoomAt(Math.max(1, fitZ * 2.5) / z, e.clientX, e.clientY); else fit(); });
    img.addEventListener('load', () => { natW = img.naturalWidth; natH = img.naturalHeight; ui.msg.textContent = ''; fit(); });
    img.addEventListener('error', () => { ui.msg.textContent = 'This image could not be loaded here.'; });
    addEventListener('resize', () => { if (isOpen()) fit(); });
    ov.addEventListener('keydown', onKey);
  }
  const isOpen = () => ui && ui.ov.classList.contains('on');
  const cur = () => items[idx];
  function box() { const r = ui.stage.getBoundingClientRect(); const capH = capHidden || !cur().cap ? 0 : ui.cap.offsetHeight; return { w: r.width, h: r.height - capH, x: r.left, y: r.top }; }
  function fit() {
    if (!natW) return;
    const b = box();
    fitZ = Math.min((b.w - 40) / natW, (b.h - 70) / natH, 4);    // small images may grow up to 4×
    z = fitZ; tx = (b.w - natW * z) / 2; ty = 54 + (b.h - 54 - natH * z) / 2;
    paint();
  }
  function setZoom(nz) { const b = box(); zoomAt(nz / z, b.x + b.w / 2, b.y + b.h / 2); }
  const zoomBy = f => setZoom(z * f);
  function zoomAt(f, cx, cy) {
    const nz = Math.max(Math.min(fitZ, 1) * 0.5, Math.min(z * f, 12));
    const r = ui.stage.getBoundingClientRect(), px = cx - r.left, py = cy - r.top;
    tx = px - (px - tx) * (nz / z); ty = py - (py - ty) * (nz / z); z = nz;
    paint();
  }
  function paint() {
    ui.img.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
    ui.zoomTxt.textContent = Math.round(z * 100) + '%';
    ui.stage.classList.toggle('zoomed', z > fitZ + 0.01);
  }
  function show() {
    const it = cur();
    natW = natH = 0; ui.msg.textContent = 'Loading…';
    ui.img.removeAttribute('style');
    ui.img.src = it.src();
    ui.count.textContent = items.length > 1 ? (idx + 1) + ' / ' + items.length : '';
    ui.prev.hidden = ui.next.hidden = items.length < 2;
    ui.cap.textContent = '';
    if (it.cap || it.label) {
      if (it.label) ui.cap.append($('b', '', it.label + ' '));
      ui.cap.append(document.createTextNode(it.cap || ''));
    }
    ui.cap.hidden = capHidden || !(it.cap || it.label);
    if (ui.img.complete && ui.img.naturalWidth) { natW = ui.img.naturalWidth; natH = ui.img.naturalHeight; ui.msg.textContent = ''; fit(); }
    // warm the next one
    if (items.length > 1) { const n = new Image(); n.src = items[(idx + 1) % items.length].src(); }
  }
  function go(d) { idx = (idx + d + items.length) % items.length; show(); }
  function toggleCap() { capHidden = !capHidden; ui.cap.hidden = capHidden || !(cur().cap || cur().label); fit(); }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    else ui.ov.requestFullscreen().catch(() => { });
  }
  async function download() {
    const it = cur(), src = it.src();
    const name = (it.name || (it.label || 'figure').replace(/[^\w.-]+/g, '_').replace(/_+$/, '')) + (/\.(png|gif|webp|svg)(\?|$)/i.exec(src) ? '' : '');
    try {
      const blob = await (await fetch(src)).blob();
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      const a = $('a'); a.href = URL.createObjectURL(blob); a.download = /\.\w{3,4}$/.test(name) ? name : name + '.' + ext;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { window.open(src, '_blank'); }
  }
  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const map = {
      Escape: close, ArrowLeft: () => go(-1), ArrowRight: () => go(1), ArrowUp: () => go(-1), ArrowDown: () => go(1),
      '+': () => zoomBy(1.25), '=': () => zoomBy(1.25), '-': () => zoomBy(1 / 1.25), '_': () => zoomBy(1 / 1.25),
      '0': fit, '1': () => setZoom(1), c: toggleCap, f: fullscreen,
    };
    if (map[k]) { e.preventDefault(); e.stopPropagation(); if (k === 'Escape' && document.fullscreenElement) return document.exitFullscreen().catch(() => { }); map[k](); }
    else if (/^[jkmnpsevor\/?]$/.test(k)) { close(); }        // a reader shortcut (next article…): get out of the way
  }
  let returnFocus = null;
  function open(list, i) {
    if (!list || !list.length) return;
    if (!ui) build();
    items = list; idx = Math.max(0, Math.min(i || 0, list.length - 1));
    returnFocus = document.activeElement;
    ui.ov.classList.add('on'); document.documentElement.classList.add('lb-open');
    ui.ov.focus();
    show();
  }
  function close() {
    if (!isOpen()) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    ui.ov.classList.remove('on'); document.documentElement.classList.remove('lb-open');
    ui.img.removeAttribute('src');
    const it = items[idx];
    if (it && it.el) it.el.scrollIntoView({ block: 'center' });          // back in the paper at the figure you were on
    if (returnFocus && returnFocus.focus) try { returnFocus.focus({ preventScroll: true }); } catch (e) { }
  }
  addEventListener('message', e => { if (e.origin === location.origin && e.data === 'pr-pause') close(); });
  window.PRLightbox = { open, close, isOpen };
})();
