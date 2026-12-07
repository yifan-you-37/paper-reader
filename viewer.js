(async () => {
  const $ = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const main = document.getElementById('main'), nav = document.getElementById('nav');
  const key = new URLSearchParams(location.search).get('k');
  const EMBED = new URLSearchParams(location.search).has('embed');
  // Tally the files this page holds in memory (unpacked videos, PDFs, figures) for the feeds page's memory panel
  const held = new Map(), mkURL = URL.createObjectURL, rmURL = URL.revokeObjectURL;
  URL.createObjectURL = o => { const u = mkURL(o); if (o && o.size) held.set(u, o.size); return u; };
  URL.revokeObjectURL = u => { held.delete(u); rmURL(u); };
  window.prMemory = () => ({ files: [...held.values()].reduce((a, b) => a + b, 0), videos: document.querySelectorAll('video').length });   // shown inside the feeds page
  if (EMBED) {
    document.documentElement.classList.add('embed');
    addEventListener('message', e => {                   // the feeds page hides this article: stop its videos
      if (e.origin === location.origin && e.data === 'pr-pause') document.querySelectorAll('video').forEach(v => v.pause());
    });
    addEventListener('keydown', e => {                   // feed shortcuts still work while this pane has focus
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '')) return;
      if (/^[jkmnpsevor\/?]$/.test(e.key)) { e.preventDefault(); parent.postMessage({ prKey: e.key, shift: e.shiftKey }, location.origin); }
    });
  }
  const store = key ? await chrome.storage.session.get(key) : {};
  let D = store[key];
  main.textContent = '';
  if (!D) { main.append($('p', 'muted', 'This reader tab has expired (Chrome was restarted). Go back to the article and click the Paper Reader button again.')); return; }

  // The reader opens straight away; the article page may still be loading. Show progress until its details arrive.
  if (D.pending || D.error) {
    const STEPS = [['page', 'Waiting for the publisher\'s page to load'], ['finishing', 'Page is usable, giving it a moment to finish'], ['reading', 'Reading title, authors, figures, videos and supplements']];
    document.title = D.title || 'Paper Reader';
    const hdr = $('div', 'loading');
    const t = $('h1', '', D.title || 'Opening article…');
    const ul = $('ul', 'steps');
    const err = $('p', 'status bad');
    const orig = $('a', '', 'Open the publisher\'s page'); orig.href = D.url;
    hdr.append($('div', 'sub', (() => { try { return new URL(D.url).hostname; } catch (e) { return ''; } })()), t, ul, err);
    main.append(hdr);
    const paint = v => {
      if (v.title) { t.textContent = v.title; document.title = v.title; }
      ul.textContent = '';
      const cur = STEPS.findIndex(x => x[0] === v.step);
      STEPS.forEach(([k, label], i) => ul.append($('li', i < cur ? 'done' : i === cur ? 'now' : 'todo', label)));
      if (v.error) { err.textContent = 'Could not read the article page: ' + v.error + '. '; err.append(orig); ul.querySelectorAll('.now').forEach(li => li.className = 'todo'); }
    };
    paint(D);
    D = await new Promise(resolve => {
      const l = (ch, area) => {
        if (area !== 'session' || !ch[key]) return;
        const v = ch[key].newValue;
        if (!v) return;
        if (v.pending || v.error) { paint(v); return; }
        chrome.storage.onChanged.removeListener(l);
        resolve(v);
      };
      chrome.storage.onChanged.addListener(l);
    });
    main.textContent = '';
  }

  document.title = D.title;
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.playAllStart) SET.playAllStart = ch.playAllStart.newValue; });
  const SET = await chrome.storage.sync.get({ autoZip: false, playAllStart: 5, videoTile: 340, showVideos: true, figTables: 'together' });
  const TOGETHER = SET.figTables === 'together';
  const MB = n => (n / 1048576).toFixed(1) + ' MB';
  const isVid = n => /\.(mp4|m4v|mov|webm|ogv|mkv|avi|mpe?g|wmv)$/i.test(n);
  const playable = n => /\.(mp4|m4v|mov|webm|ogv)$/i.test(n);
  const mime = n => /\.(mp4|m4v|mov)$/i.test(n) ? 'video/mp4' : /\.webm$/i.test(n) ? 'video/webm' : /\.pdf$/i.test(n) ? 'application/pdf' : /\.png$/i.test(n) ? 'image/png' : /\.jpe?g$/i.test(n) ? 'image/jpeg' : /\.gif$/i.test(n) ? 'image/gif' : '';


  // ---------- fetching through the article tab ----------
  // Some sites (e.g. science.org behind Cloudflare) refuse requests that come from the extension.
  // The article tab is allowed, so we ask a small script there to download the file and stream it back.
  function tabFetcher(url, name, probe) {
    const port = chrome.runtime.connect({ name });
    (async () => {
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const type = r.headers.get('content-type') || '';
        if (probe) {
          const rd0 = r.body.getReader(), first = (await rd0.read()).value || new Uint8Array();
          rd0.cancel().catch(() => { });
          port.postMessage({ probe: { type, size: +r.headers.get('content-length') || 0, head: Array.from(first.subarray(0, 64)) } });
          return;
        }
        if (/text\/html/i.test(type)) throw new Error('the site sent a web page instead of the file (login or bot check)');
        const total = +r.headers.get('content-length') || 0, rd = r.body.getReader();
        let got = 0, buf = [], bl = 0;
        const flush = () => {
          if (!bl) return;
          const all = new Uint8Array(bl); let o = 0;
          for (const b of buf) { all.set(b, o); o += b.length; }
          let s = '';
          for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
          port.postMessage({ chunk: btoa(s), got, total });
          buf = []; bl = 0;
        };
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          buf.push(value); bl += value.length; got += value.length;
          if (bl >= 2097152) flush();
        }
        flush();
        port.postMessage({ done: true, type });
      } catch (e) { port.postMessage({ err: e.message }); }
    })();
  }
  const waiters = {};
  let seq = 0;
  chrome.runtime.onConnect.addListener(port => {
    const w = waiters[port.name];
    if (!w) return;
    const parts = [];
    port.onMessage.addListener(m => {
      if (m.err) { delete waiters[port.name]; w.reject(new Error(m.err)); return; }
      if (m.probe) { delete waiters[port.name]; w.resolve(m.probe); return; }
      if (m.chunk) {
        const bin = atob(m.chunk), u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        parts.push(u);
        if (w.onProgress) w.onProgress(m.got, m.total);
      }
      if (m.done) { delete waiters[port.name]; w.resolve(new Blob(parts, { type: m.type })); }
    });
    port.onDisconnect.addListener(() => { if (waiters[port.name]) { delete waiters[port.name]; w.reject(new Error('the article tab stopped responding')); } });
  });
  let running = 0; const queue = [];
  const pump = () => { while (running < 2 && queue.length) { const job = queue.shift(); running++; job().finally(() => { running--; pump(); }); } };
  // Where blocked downloads are made from, in order:
  //   1. the article tab, if it is still open on the publisher's page (reader opened with the button);
  //   2. a hidden frame of the publisher's page inside this reader tab (no extra tab);
  //   3. a minimized window on the article, closed again when idle.
  let helperP = null, helperId = null, helperWin = null, helperTimer = null;
  const originOf = u => { try { return new URL(u).origin; } catch (e) { return ''; } };
  async function articleTabIfOpen(fileUrl) {
    if (!D.tabId) return null;
    try { const t = await chrome.tabs.get(D.tabId); if ([originOf(D.url), originOf(fileUrl)].includes(originOf(t.url))) return t.id; } catch (e) { }
    return null;
  }
  // -- hidden frame --
  let frameP = null, frameEl = null, frameTimer = null, frameDead = false;
  const frameJobs = {};
  function hiddenFrame() {
    if (frameP) return frameP;
    frameP = new Promise((resolve, reject) => {
      const nonce = Math.random().toString(36).slice(2);
      const to = setTimeout(() => { frameDead = true; reject(new Error('publisher page did not load in the background')); }, 15000);
      const onC = port => {
        if (port.name !== 'pr-frame-' + nonce) return;
        chrome.runtime.onConnect.removeListener(onC);
        clearTimeout(to);
        port.onMessage.addListener(m => {
          const j = frameJobs[m.id]; if (!j) return;
          if (m.err) { delete frameJobs[m.id]; j.reject(new Error(m.err)); return; }
          if (m.probe) { delete frameJobs[m.id]; j.resolve(m.probe); return; }
          if (m.chunk) {
            const bin = atob(m.chunk), u = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
            j.parts.push(u);
            if (j.onProgress) j.onProgress(m.got, m.total);
          }
          if (m.done) { delete frameJobs[m.id]; j.resolve(new Blob(j.parts, { type: m.type })); }
        });
        port.onDisconnect.addListener(() => { frameP = null; frameEl && frameEl.remove(); frameEl = null; Object.values(frameJobs).forEach(j => j.reject(new Error('background page closed'))); });
        resolve(port);
      };
      chrome.runtime.onConnect.addListener(onC);
      frameEl = document.createElement('iframe');
      frameEl.name = 'pr-helper-' + nonce;
      frameEl.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');   // no top-navigation: it can't take over the reader
      frameEl.setAttribute('aria-hidden', 'true');
      frameEl.tabIndex = -1;
      frameEl.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;opacity:0;pointer-events:none;border:0';
      frameEl.src = D.url;
      document.body.append(frameEl);
    }).catch(e => { frameP = null; frameEl && frameEl.remove(); frameEl = null; throw e; });
    return frameP;
  }
  let jobSeq = 0;
  async function viaFrame(url, onProgress, probe) {
    const port = await hiddenFrame();
    const id = ++jobSeq;
    const done = new Promise((resolve, reject) => { frameJobs[id] = { resolve, reject, onProgress, parts: [] }; });
    port.postMessage({ id, url, probe: !!probe });
    const blob = await done;
    clearTimeout(frameTimer);
    frameTimer = setTimeout(() => { if (!Object.keys(frameJobs).length && frameEl) { frameEl.remove(); frameEl = null; frameP = null; } }, 60000);
    return blob;
  }
  // -- minimized window (last resort) --
  // Pages you open from here are for reading as they are: mark the tab so auto-open leaves it alone
  // (the mark is set before the page loads, and is used up by the first article page in that tab).
  async function openPlain(url, active = true) {
    const t = await chrome.tabs.create({ url: 'about:blank', active });
    try { await chrome.storage.session.set({ ['noauto:' + t.id]: Date.now() }); } catch (e) { }
    await chrome.tabs.update(t.id, { url });
    return t;
  }
  // Settings is one page with tabs: reuse an open Settings tab
  async function openSettingsTab(tab) {
    const base = chrome.runtime.getURL('options.html');
    const [t] = await chrome.tabs.query({ url: base + '*' });
    if (t) { await chrome.tabs.update(t.id, { url: base + '#' + tab, active: true }); chrome.windows.update(t.windowId, { focused: true }).catch(() => { }); }
    else chrome.tabs.create({ url: base + '#' + tab });
  }
  async function helperWindowTab() {
    if (!helperP) helperP = (async () => {
      // a tab borrowed from the Paper Reader group (it goes back to idle afterwards, nothing opens or closes)
      const r = await chrome.runtime.sendMessage({ type: 'pool-acquire', url: D.url });
      if (!r || r.error || !r.tabId) throw new Error((r && r.error) || 'no background tab');
      const tabId = r.tabId;
      helperId = tabId;
      const want = originOf(D.url);
      for (let i = 0; i < 100; i++) {
        const cur = await chrome.tabs.get(tabId);
        if (cur.status === 'complete' && originOf(cur.url) === want) break;
        await new Promise(r => setTimeout(r, 250));
      }
      return tabId;
    })().catch(e => { helperP = null; throw e; });
    return helperP;
  }
  function closeHelper() {
    if (helperId) chrome.runtime.sendMessage({ type: 'pool-release', tabId: helperId }).catch(() => { });
    helperWin = null; helperId = null; helperP = null;
  }
  function touchHelper() {
    clearTimeout(helperTimer);
    helperTimer = setTimeout(() => { if (helperId && running === 0 && !queue.length) closeHelper(); else touchHelper(); }, 45000);
  }
  addEventListener('pagehide', () => closeHelper());
  async function viaTab(tabId, url, onProgress, probe) {
    const name = 'pr-' + Date.now() + '-' + (++seq);
    const done = new Promise((res, rej) => { waiters[name] = { resolve: res, reject: rej, onProgress }; });
    try { await chrome.scripting.executeScript({ target: { tabId }, func: tabFetcher, args: [url, name, !!probe] }); }
    catch (e) { delete waiters[name]; throw e; }
    return done;
  }
  function fetchViaTab(url, onProgress, probe) {
    return new Promise((resolve, reject) => {
      queue.push(async () => {
        try {
          const t = await articleTabIfOpen(url);
          if (t) { resolve(await viaTab(t, url, onProgress, probe)); return; }
          if (!frameDead) {
            try { resolve(await viaFrame(url, onProgress, probe)); return; } catch (e) { frameDead = true; /* fall through to a window */ }
          }
          const h = await helperWindowTab();
          const blob = await viaTab(h, url, onProgress, probe);
          touchHelper();
          resolve(blob);
        } catch (e) { reject(new Error('could not reach the publisher page (' + e.message + ')')); }
      });
      pump();
    });
  }

  async function fetchDirect(url, onProgress) {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const type = r.headers.get('content-type') || '';
    if (/text\/html/i.test(type)) throw new Error('got a web page instead of the file');
    const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (onProgress) onProgress(got, total);
    }
    return { buf: await new Blob(parts).arrayBuffer(), type };
  }
  async function fetchBuf(url, onProgress) {
    try { return await fetchDirect(url, onProgress); }
    catch (e) {
      const blob = await fetchViaTab(url, onProgress);
      return { buf: await blob.arrayBuffer(), type: blob.type };
    }
  }
  const progressText = (what, got, total) => what + ': ' + MB(got) + (total ? ' of ' + MB(total) : '');

  // ---------- nav ----------
  function navLink(id, text) {
    let a = nav.querySelector('a[data-id="' + id + '"]');
    if (!a) {
      a = $('a'); a.dataset.id = id; a.href = '#' + id; nav.append(a);
      a.onclick = ev => {                    // scroll without adding a history entry, so Back still means "back to the publisher"
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
        const el = document.getElementById(id);
        if (el) { ev.preventDefault(); el.scrollIntoView(); }
      };
    }
    a.textContent = text;
  }
  nav.append($('span', 't', EMBED ? '' : D.title));          // in Paper Feeds the title is right below; keep the bar to the sections
  if (D.abstract.length) navLink('abstract', 'Abstract');
  if (SET.showVideos) navLink('videos', 'Videos');
  const nTab = (D.tables || []).length;
  if (TOGETHER && nTab) navLink('figures', 'Figures & tables (' + (D.figures.length + nTab) + ')');
  else {
    navLink('figures', 'Figures (' + D.figures.length + ')');
    if (nTab) navLink('tables', 'Tables (' + nTab + ')');
  }
  navLink('supp', 'Supplementary');
  // Original: the publisher's page. Switch to its tab if it is still open; otherwise open it in this tab.
  // fromBack: the browser's Back button brought us here, so a reader opened in its own tab closes itself.
  async function goPublisher(fromBack) {
    if (EMBED) { openPlain(D.url); return; }
    let me = null;
    try {
      const want = new URL(D.url); want.hash = '';
      me = await chrome.tabs.getCurrent();
      if (D.tabId) {
        const t = await chrome.tabs.get(D.tabId).catch(() => null);
        if (t && new URL(t.url).origin === want.origin) {
          await chrome.tabs.update(t.id, { active: true });
          if (fromBack) await chrome.tabs.remove(me.id);
          return;
        }
      }
      await chrome.storage.session.set({ ['shown:' + me.id + ':' + want.href]: 1, ['noauto:' + me.id]: Date.now() });     // don't bounce back into the reader
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [me.id * 2 + 1, me.id * 2 + 2] });
    } catch (e) { }
    if (fromBack) location.replace(D.url); else location.href = D.url;
  }
  const SAMETAB = !EMBED;
  async function sameTab(ev, a) {                         // a plain link that replaces this reader tab
    ev.preventDefault();
    try { const me = await chrome.tabs.getCurrent(); await chrome.storage.session.set({ ['noauto:' + me.id]: Date.now() }); } catch (e) { }
    location.href = a.href;
  }

  // links to web pages: open them through openPlain (new tab, or ⌘/Ctrl/middle-click for a background tab)
  const linkClick = ev => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href^="http"]');
    if (!a || ev.defaultPrevented || ev.button > 1) return;
    const bg = ev.metaKey || ev.ctrlKey || ev.button === 1;
    if (!bg && a.target !== '_blank' && (a.onclick || SAMETAB)) return SAMETAB && !a.onclick ? sameTab(ev, a) : undefined;
    ev.preventDefault();
    openPlain(a.href, !bg);
  };
  document.addEventListener('click', linkClick, true);
  document.addEventListener('auxclick', linkClick, true);
  const orig = $('a', '', 'Original'); orig.href = D.url; orig.title = 'The publisher\'s page for this article';
  orig.onclick = (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button === 1) return;   // let ⌘-click open a new tab as usual
    ev.preventDefault();
    goPublisher(false);
  };
  // Back button. Chrome's Back skips pages the user never clicked on, and the publisher's page was left
  // automatically, so Back would jump past it (or be greyed out in a new reader tab). As soon as you click
  // or press a key in the reader, it adds one history entry of its own; Back then lands on that entry and
  // the reader takes you to the publisher's page itself.
  let backArmed = false;
  const armBack = () => {
    if (backArmed || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    backArmed = true;
    history.pushState({ pr: 'back' }, '');
  };
  if (!EMBED) {
    addEventListener('pointerdown', armBack, true);
    addEventListener('keydown', armBack, true);
  }
  addEventListener('popstate', e => {
    if (backArmed && !(e.state && e.state.pr)) { backArmed = false; goPublisher(true); }
  });
  if (!EMBED) nav.append(orig);                          // Paper Feeds has its own Publisher button
  if (D.pdf) {
    const pdf = $('a', '', 'PDF'); pdf.href = D.pdf; pdf.target = '_blank'; pdf.title = 'The publisher\'s PDF of this article (new tab)';
    nav.append(pdf);
  }
  const busyEl = $('span', 'busy'); nav.append(busyEl);
  setInterval(() => {
    const vids = [...document.querySelectorAll('#vgrid video')].filter(v => v.readyState < 1 && !v.error && v.getAttribute('src')).length
      + document.querySelectorAll('#vgrid .loadcard:not(.idle)').length;
    const docs = [...document.querySelectorAll('.status')].filter(x => /^(Downloading|Converting|Unpacking|Loading)/.test(x.textContent)).length
      + [...document.querySelectorAll('.doc .name')].filter(n => /checking file type|looking inside/.test(n.textContent)).length;
    const parts = [];
    if (vids) parts.push(vids + ' video' + (vids > 1 ? 's' : ''));
    if (docs) parts.push(docs + ' document' + (docs > 1 ? 's' : ''));
    busyEl.textContent = parts.length ? 'Still loading: ' + parts.join(', ') : '';
  }, 600);
  if (!EMBED) { const fd = $('a', '', 'Feeds'); fd.href = chrome.runtime.getURL('feeds.html'); fd.title = 'Your journal feeds'; nav.append(fd); }
  if (!EMBED) { const gear = $('a', '', 'Settings'); gear.onclick = () => openSettingsTab('reader'); nav.append(gear); }   // Paper Feeds has ⚙ Settings

  // ---------- update check (compares with the manifest on GitHub) ----------
  (async () => {
    try {
      const r = await fetch('https://raw.githubusercontent.com/yifan-you-37/paper-reader/main/manifest.json', { cache: 'no-store' });
      const latest = (await r.json()).version, cur = chrome.runtime.getManifest().version;
      const a = latest.split('.').map(Number), b = cur.split('.').map(Number);
      let newer = false;
      for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) { newer = (a[i] || 0) > (b[i] || 0); break; } }
      if (newer) {
        const u = $('a', 'update', 'Update available: v' + latest + ' (you have v' + cur + ')');
        u.href = 'https://github.com/yifan-you-37/paper-reader#updating'; u.target = '_blank';
        nav.append(u);
      }
    } catch (e) { /* offline or GitHub unreachable: skip quietly */ }
  })();


  // ---------- header ----------
  const sub = [D.journal, D.date, D.doi ? 'doi:' + D.doi : ''].filter(Boolean).join('  ·  ');
  if (sub) main.append($('div', 'sub', sub));
  main.append($('h1', '', D.title));
  const people = D.people || [];
  if (people.length) {
    const many = (D.affs || []).length > 1;
    const box = $('div', 'authors');
    people.forEach((p, i) => {
      const s = $('span', 'au', p.name), sup = $('sup');
      if (many && p.aff.length) sup.append(p.aff.map(a => a + 1).join(','));
      if (p.equal) sup.append($('span', 'mk', '†'));
      if (p.corr) {
        const m = $(p.email ? 'a' : 'span', 'mk', '✉');
        m.title = p.email ? 'Corresponding author: ' + p.email : 'Corresponding author';
        if (p.email) m.href = 'mailto:' + p.email;
        sup.append(m);
      }
      if (p.orcid) { const o = $('a', 'orcid', 'iD'); o.href = p.orcid; o.target = '_blank'; o.title = 'ORCID profile'; sup.append(o); }
      if (sup.childNodes.length) s.append(sup);
      box.append(s);
      if (i < people.length - 1) box.append(', ');
    });
    main.append(box);
    const legend = [];
    if (people.some(p => p.corr)) legend.push('✉ corresponding author');
    if (people.some(p => p.equal)) legend.push('† contributed equally');
    if (people.some(p => p.orcid)) legend.push('iD ORCID');
    if (legend.length) main.append($('div', 'legend', legend.join('   ·   ')));
    if ((D.affs || []).length) {
      const ol = $(many ? 'ol' : 'ul', 'affs' + (many ? '' : ' single'));
      D.affs.forEach(a => ol.append($('li', '', a)));
      const fold = $('details', 'affold'), sum = $('summary', '', many ? D.affs.length + ' affiliations' : 'Affiliation');
      fold.append(sum, ol);                       // folded: click to see where the authors are from
      main.append(fold);
    }
    const extra = (D.notes || []).filter(n => !/correspond|to whom|contributed equally|equal contribution|equally to this work/i.test(n.text) && !people.some(p => p.corr && p.email && n.text.includes(p.email)));
    extra.forEach(n => main.append($('div', 'anote', (n.label ? n.label + ' ' : '') + n.text)));
  } else if (D.authors.length) main.append($('div', 'authors', D.authors.join(', ')));

  const section = (title, id) => { const h = $('h2', '', title); h.id = id; main.append(h); return h; };

  // ---------- abstract ----------
  if (D.abstract.length) {
    section('Abstract', 'abstract');
    const box = $('div', 'abstract');
    D.abstract.forEach(t => box.append($('p', '', t)));
    main.append(box);
  }

  // ---------- figures ----------
  const LABEL = /^((?:fig(?:ure)?|scheme|graphical abstract)\.?\s*[A-Z]?\d*[A-Za-z]?\s*[.:|]?)\s*/i;
  // every figure (and table shown as a picture), in page order, for the full-screen viewer and the strip
  const gallery = [];
  function addToGallery(img, cap, label, el) {
    const it = { src: () => img.currentSrc || img.src, cap, label, el, img };
    gallery.push(it);
    img.onclick = () => window.PRLightbox && PRLightbox.open(gallery, gallery.indexOf(it));
    img.title = 'Full screen (← → for the other figures)';
    return it;
  }
  const figH = section(TOGETHER && nTab ? 'Figures & tables (' + (D.figures.length + nTab) + ')' : 'Figures (' + D.figures.length + ')', 'figures');
  if (!D.figures.length && !(TOGETHER && nTab)) main.append($('p', 'empty', 'No figures found on the page.'));
  function figBox(f) {
    const box = $('div', 'fig'), img = $('img');
    img.src = f.src; img.loading = 'lazy'; img.title = 'Open full size';
    let imgRetried = false;
    img.onerror = async () => {
      if (imgRetried) return; imgRetried = true;
      try { img.src = URL.createObjectURL(await fetchViaTab(f.src)); } catch (e) { img.alt = 'Figure could not be loaded here: ' + e.message; }
    };
    box.append(img);
    { const m = (f.cap || '').match(LABEL); addToGallery(img, m && m[1].trim() ? f.cap.slice(m[0].length) : (f.cap || ''), m && m[1].trim() ? m[1].trim().replace(/[.:|]$/, '') : '', box); }
    if (f.cap) {
      const c = $('div', 'cap'), m = f.cap.match(LABEL);
      if (m && m[1].trim()) { c.append($('b', '', m[1].trim() + ' ')); c.append(document.createTextNode(f.cap.slice(m[0].length))); }
      else c.textContent = f.cap;
      box.append(c);
    }
    return box;
  }

  // ---------- tables ----------
  // Table markup comes from the publisher's page: rebuild it from a short list of harmless tags and attributes.
  const T_TAGS = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'CAPTION', 'COLGROUP', 'COL', 'SUP', 'SUB', 'I', 'EM', 'B', 'STRONG', 'BR', 'SPAN', 'P', 'DIV', 'UL', 'OL', 'LI', 'IMG', 'A', 'U', 'SMALL', 'HR']);
  function safeNodes(html) {
    const src = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html').body;
    const copy = n => {
      if (n.nodeType === 3) return document.createTextNode(n.nodeValue);
      if (n.nodeType !== 1) return null;
      if (!T_TAGS.has(n.tagName)) { const f = document.createDocumentFragment(); n.childNodes.forEach(c => { const x = copy(c); if (x) f.append(x); }); return f; }
      const el = document.createElement(n.tagName.toLowerCase());
      for (const a of ['colspan', 'rowspan']) { const v = n.getAttribute(a); if (v && /^\d{1,3}$/.test(v)) el.setAttribute(a, v); }
      const al = n.getAttribute('align'); if (al && /^(left|right|center)$/i.test(al)) el.style.textAlign = al.toLowerCase();
      if (n.tagName === 'IMG') { const u = n.getAttribute('src') || ''; if (!/^https:\/\//.test(u)) return document.createTextNode(n.getAttribute('alt') || ''); el.src = u; el.alt = n.getAttribute('alt') || ''; el.loading = 'lazy'; }
      if (n.tagName === 'A') { const h = n.getAttribute('href') || ''; if (/^https?:\/\//.test(h)) { el.href = h; el.target = '_blank'; el.rel = 'noopener'; } }
      n.childNodes.forEach(c => { const x = copy(c); if (x) el.append(x); });
      return el;
    };
    const f = document.createDocumentFragment();
    src.childNodes.forEach(c => { const x = copy(c); if (x) f.append(x); });
    return f;
  }
  // Springer / Nature show only a link in the article: the table lives on its own page
  async function remoteTable(url) {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const box = doc.querySelector('.c-article-table-container, [data-container-section=table], .c-article-section__content table') || doc.querySelector('main') || doc.body;
    const tbls = [...box.querySelectorAll('table')];
    if (!tbls.length) throw new Error('no table on that page');
    const tx = n => n.textContent.replace(/\s+/g, ' ').trim();
    const notes = [...doc.querySelectorAll('.c-article-table-footer')].flatMap(n => { let li = n.querySelectorAll('li'); if (li.length < 2) li = n.querySelectorAll('p'); return (li.length > 1 ? [...li] : [n]).map(tx); }).filter(Boolean);
    return { html: tbls.map(t => t.outerHTML).join(''), notes };
  }
  function tblBox(t) {
      const box = $('div', 'tbl'), c = $('div', 'cap');
      if (t.label) c.append($('b', '', t.label + ' '));
      c.append(document.createTextNode(t.cap || ''));
      box.append(c);
      const body = $('div', 'tblscroll'), notes = $('div', 'tblnotes');
      const fill = (html, ns) => { body.textContent = ''; body.append(safeNodes(html)); notes.textContent = ''; (ns || []).forEach(n => notes.append($('p', '', n))); };
      if (t.html) fill(t.html, t.notes);
      else if (t.img) { const img = $('img'); img.src = t.img; img.loading = 'lazy'; addToGallery(img, t.cap || '', t.label || '', box); body.classList.add('pic'); body.append(img); fill2(); }
      else if (t.remote) {
        body.append($('p', 'muted', 'Loading table…'));
        remoteTable(t.remote).then(r => fill(r.html, r.notes)).catch(e => {
          body.textContent = ''; const p = $('p', 'muted', 'Could not load this table here (' + e.message + '). ');
          const a = $('a', '', 'Open it on the publisher\'s site'); a.href = t.remote; a.target = '_blank'; p.append(a); body.append(p);
        });
      }
      function fill2() { (t.notes || []).forEach(n => notes.append($('p', '', n))); }
      box.append(body, notes);
      return box;
  }
  const strip = $('div', 'figstrip'); figH.after(strip);
  if (TOGETHER && nTab) {                // in the order they appear in the paper
    const items = D.figures.map((x, i) => ({ x, fig: true, o: x.at ?? i })).concat(D.tables.map((x, i) => ({ x, fig: false, o: x.at ?? 1e6 + i })));
    items.sort((a, b) => a.o - b.o).forEach(it => main.append(it.fig ? figBox(it.x) : tblBox(it.x)));
  } else {
    D.figures.forEach(f => main.append(figBox(f)));
    if (nTab) { section('Tables (' + nTab + ')', 'tables'); D.tables.forEach(t => main.append(tblBox(t))); }
  }

  // the strip: a row of small figures under the heading; click one to see it full screen
  if (gallery.length > 1) {
    gallery.forEach((it, i) => {
      const b = $('button', 'thumb'); b.title = (it.label || 'Figure ' + (i + 1)) + (it.cap ? ': ' + it.cap.slice(0, 140) : '');
      const im = $('img'); im.loading = 'lazy'; im.alt = ''; im.src = it.src();
      it.img.addEventListener('load', () => { if (im.src !== it.src()) im.src = it.src(); });   // a figure fetched another way
      b.append(im, $('span', '', it.label ? it.label.replace(/^fig(?:ure)?\.?\s*/i, '') : String(i + 1)));
      b.onclick = () => PRLightbox.open(gallery, i);
      strip.append(b);
    });
  } else strip.remove();

  // ---------- videos ----------
  if (!SET.showVideos) { D.videos = []; D.embeds = []; }
  const vidH = section('Videos', 'videos');
  const bar = $('div', 'bar');
  const all = () => [...document.querySelectorAll('#vgrid video')];
  [['Play all', v => {
      if (v.dataset.autoMid === '1') {             // still at the halfway frame we picked: start near the beginning
        const x = Math.max(0, +SET.playAllStart || 0);
        v.currentTime = x < v.duration ? x : 0;
      }
      v.play();
    }], ['Pause all', v => v.pause()],
   ['All to middle', v => { if (isFinite(v.duration)) v.currentTime = v.duration / 2; }],
   ['All to start', v => { v.currentTime = 0; }]].forEach(([t, f]) => { const b = $('button', '', t); b.onclick = () => all().forEach(f); bar.append(b); });
  // speed for every video at once (each video also has its own)
  const SPEEDS = [0.25, 0.5, 1, 2];
  const spTxt = r => (r === 0.25 ? '¼' : r === 0.5 ? '½' : String(r)) + '×';
  const speedAll = $('div', 'speedall'); speedAll.append($('span', 'muted', 'Speed'));
  const spBtns = SPEEDS.map(r => { const b = $('button', 'preset', spTxt(r)); b.title = 'Play every video at ' + r + '×'; b.onclick = () => { all().forEach(v => setRate(v, r)); spBtns.forEach((x, i) => x.classList.toggle('on', SPEEDS[i] === r)); }; return b; });
  spBtns[2].classList.add('on');
  speedAll.append(...spBtns); bar.append(speedAll);
  function setRate(v, r) { v.playbackRate = r; v.defaultPlaybackRate = r; const c = v.closest('.card'); const b = c && c.querySelector('.vctl .rate'); if (b) b.textContent = spTxt(r); }
  // Frame stepping: the frame length is measured while a video plays (requestVideoFrameCallback); 1/30 s until then
  function frameDur(v) { return +v.dataset.frame || 1 / 30; }
  function watchFrames(v) {
    if (!v.requestVideoFrameCallback) return;
    let last = null;
    const cb = (now, m) => {
      if (last != null) { const d = m.mediaTime - last; if (d > 0.004 && d < 0.2 && (!v.dataset.frame || d < +v.dataset.frame)) v.dataset.frame = d.toFixed(5); }
      last = m.mediaTime;
      if (!v.dataset.frameN || +v.dataset.frameN < 30) { v.dataset.frameN = (+v.dataset.frameN || 0) + 1; v.requestVideoFrameCallback(cb); }
    };
    v.addEventListener('play', () => { last = null; v.dataset.frameN = 0; v.requestVideoFrameCallback(cb); });
  }
  function stepFrame(v, n) { v.pause(); delete v.dataset.autoMid; v.currentTime = Math.max(0, Math.min((v.duration || 1e9) - 0.001, v.currentTime + n * frameDur(v))); }
  function cycleRate(v, d) { const i = SPEEDS.indexOf(v.playbackRate); setRate(v, SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 2 : i) + d))]); }
  // keys for the video under the pointer (or the last one you used): , . one frame back / forward, < > slower / faster, l loop
  let activeVid = null;
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '') || (window.PRLightbox && PRLightbox.isOpen())) return;
    const v = activeVid && document.contains(activeVid) ? activeVid : null; if (!v) return;
    const act = { ',': () => stepFrame(v, -1), '.': () => stepFrame(v, 1), '<': () => cycleRate(v, -1), '>': () => cycleRate(v, 1) }[e.key];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); }
  }, true);
  const grid = $('div', 'grid'); grid.id = 'vgrid';
  // tile size: slider + presets, remembered between papers
  const MAXW = 1000;                                  // slider at the right end = one video per row
  const sizer = $('div', 'sizer');
  const slider = $('input'); slider.type = 'range'; slider.min = 180; slider.max = MAXW; slider.step = 10;
  slider.title = 'Video tile size';
  const presets = [['S', 220, 'Small tiles'], ['M', 340, 'Medium tiles'], ['L', 480, 'Large tiles'], ['1', MAXW, 'One video per row']];
  const pbtns = presets.map(([t, w, tip]) => { const b = $('button', 'preset', t); b.title = tip; b.onclick = () => setTile(w, true); return b; });
  sizer.append($('span', 'muted', 'Size'), slider, ...pbtns);
  bar.append(sizer);
  // Default size follows the number of videos: L up to 4, M up to 6, S beyond. Picking a size yourself
  // keeps it for this article; the next article starts from the default again.
  let manualTile = false, vidCount = 0;
  const autoTile = () => vidCount <= 4 ? 480 : vidCount <= 6 ? 340 : 220;
  function setTile(w, manual) {
    if (manual) manualTile = true;
    w = Math.max(180, Math.min(MAXW, +w || 340));
    slider.value = w;
    grid.style.gridTemplateColumns = w >= MAXW ? '1fr' : 'repeat(auto-fill, minmax(' + w + 'px, 1fr))';
    pbtns.forEach((b, i) => b.classList.toggle('on', presets[i][1] === w));
  }
  slider.oninput = () => setTile(slider.value, false);
  slider.onchange = () => setTile(slider.value, true);
  setTile(autoTile(), false);
  main.append(bar, grid);
  const countVids = () => { if (!SET.showVideos) return; if (!manualTile && +slider.value !== autoTile()) setTile(autoTile(), false); vidH.textContent = 'Videos (' + vidCount + ')'; navLink('videos', 'Videos (' + vidCount + ')'); };

  function videoCard(src, label, name, href) {
    vidCount++; countVids();
    const c = $('div', 'card'), v = $('video');
    v.controls = v.muted = v.loop = v.playsInline = true;
    v.preload = 'metadata';
    v.addEventListener('loadedmetadata', () => {
      if (isFinite(v.duration) && v.duration > 0) { v.dataset.autoMid = 'pending'; v.currentTime = v.duration / 2; }
    }, { once: true });
    // autoMid = '1' while the video still sits at the halfway frame we chose; any later seek or play clears it
    v.addEventListener('seeked', () => { if (v.dataset.autoMid === 'pending') v.dataset.autoMid = '1'; else delete v.dataset.autoMid; });
    v.addEventListener('play', () => { if (v.dataset.autoMid === '1' && !v.dataset.playAll) delete v.dataset.autoMid; });
    watchFrames(v);
    const ctl = $('div', 'vctl');
    const cb = (t, tip, f, cls) => { const b = $('button', cls || '', t); b.title = tip; b.onclick = e => { e.stopPropagation(); activeVid = v; f(b); }; return b; };
    ctl.append(
      cb('‹ frame', 'One frame back ( , )', () => stepFrame(v, -1)),
      cb('frame ›', 'One frame forward ( . )', () => stepFrame(v, 1)),
      cb('1×', 'Speed: click for the next ( < > )', () => cycleRate(v, (SPEEDS.indexOf(v.playbackRate) === SPEEDS.length - 1) ? -9 : 1), 'rate'),
      cb('⟲ loop', 'Loop on / off', b => { v.loop = !v.loop; b.classList.toggle('on', v.loop); }, 'loop on'),
      cb('⛶', 'Full screen', () => (v.requestFullscreen ? v.requestFullscreen() : null)));
    if (speedAll.querySelector('.on') && speedAll.querySelector('.on') !== spBtns[2]) setRate(v, SPEEDS[spBtns.findIndex(x => x.classList.contains('on'))]);
    c.addEventListener('pointerenter', () => { activeVid = v; });
    v.addEventListener('play', () => { activeVid = v; });
    const lbl = $('div', 'lbl');
    if (label && label !== name) lbl.append($('div', '', label));
    const a = $('a', '', name); a.href = href || src; a.target = '_blank'; if (src.startsWith('blob:')) a.download = name;
    lbl.append(a);
    if (!playable(name) && /\.(avi|wmv|mkv|mpe?g)$/i.test(name)) {
      const ph = $('div', 'loadcard idle muted', 'Chrome can\'t play .' + name.split('.').pop() + ' files. Use the link below to download it.');
      c.append(ph, lbl); grid.append(c);
      return c;
    }
    let retried = src.startsWith('blob:');
    v.onerror = async () => {
      if (!retried) {
        retried = true;
        const st = $('div', 'status', 'Loading through the article tab…'); lbl.append(st);
        try {
          const blob = await fetchViaTab(src, (g, t) => { st.textContent = progressText('Loading through the article tab', g, t); });
          st.remove();
          v.src = URL.createObjectURL(new Blob([blob], { type: mime(name) || 'video/mp4' }));
          return;
        } catch (e) { st.className = 'status bad'; st.textContent = 'Could not load this video here (' + e.message + '). Use the link to open it.'; return; }
      }
      lbl.append($('div', 'err', 'Could not load this video here. Use the link to open it.'));
    };
    v.src = src;
    c.append(v, ctl, lbl); grid.append(c);
    if (v.playbackRate !== 1) ctl.querySelector('.rate').textContent = spTxt(v.playbackRate);
    return c;
  }
  function frameCard(src, label, anchor) {
    vidCount++; countVids();
    const c = $('div', 'card'), fr = $('iframe');
    fr.src = src; fr.allow = 'fullscreen; encrypted-media'; fr.allowFullscreen = true;
    const lbl = $('div', 'lbl', label);
    const a = $('a', '', 'Watch on the article page'); a.href = D.url.split('#')[0] + (anchor ? '#' + anchor : ''); a.target = '_blank';
    lbl.append($('div', '', ''), a);
    c.append(fr, lbl);
    grid.append(c);
  }
  // Science's in-article movies (Cadmore player): the player page lists a direct MP4 download.
  async function cadmore(e) {
    const holder = $('div', 'card loadcard', 'Loading ' + (e.label || 'movie') + '…');
    grid.append(holder);
    try {
      const r = await fetch(e.src);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const html = await r.text();
      const unesc = x => x.replace(/\\u0026/g, '&').replace(/\\\//g, '/');
      const m = html.match(/Download\\?"\s*:\s*\\?"(https?:\/\/[^"\\]+(?:\\u0026[^"\\]+)*)/);
      if (!m) throw new Error('no download link');
      const fn = html.match(/DownloadFileName\\?"\s*:\s*\\?"([^"\\]+)/);
      holder.remove();
      const url = unesc(m[1]);
      videoCard(url, e.label, fn ? unesc(fn[1]) : 'movie.mp4', url);
    } catch (err) {
      holder.remove();
      frameCard(e.src, e.label, e.anchor);
    }
  }

  D.videos.forEach(v => videoCard(v.url, v.label, v.name));

  // Brightcove (Sage): ask the player for its MP4 rendition; fall back to the embedded player.
  const bcKeys = {};
  async function brightcove(e) {
    const holder = $('div', 'card loadcard', 'Loading ' + e.label + '…');
    grid.append(holder);
    const embedUrl = 'https://players.brightcove.net/' + e.account + '/' + e.player + '_default/index.html?videoId=' + encodeURIComponent(e.videoId);
    try {
      const ck = e.account + '/' + e.player;
      if (!bcKeys[ck]) bcKeys[ck] = fetch('https://players.brightcove.net/' + ck + '_default/config.json').then(r => r.json()).then(j => j.video_cloud.policy_key);
      const pk = await bcKeys[ck];
      const id = /^\d+$/.test(e.videoId) ? e.videoId : 'ref:' + e.videoId.replace(/^ref:/, '');
      const r = await fetch('https://edge.api.brightcove.com/playback/v1/accounts/' + e.account + '/videos/' + encodeURIComponent(id), { headers: { Accept: 'application/json;pk=' + pk } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const mp4 = (j.sources || []).filter(s => s.container === 'MP4' && s.src && s.src.startsWith('https')).sort((a, b) => (b.width || 0) - (a.width || 0));
      const pick = mp4.find(s => (s.width || 0) <= 1920) || mp4[0];
      if (!pick) throw new Error('no MP4');
      holder.remove();
      videoCard(pick.src, e.label, (j.name || e.label) + '.mp4', pick.src);
    } catch (err) {
      holder.remove();
      frameCard(embedUrl, e.label);
    }
  }
  D.embeds.forEach(e => e.type === 'brightcove' ? brightcove(e) : /cadmore\.media/.test(e.src) ? cadmore(e) : frameCard(e.src, e.label, e.anchor));


  // What is a supplementary file with no extension? Read its first bytes (and the server's content type).
  async function probeFile(url, depth) {
    try {
      const r = await fetch(url, { credentials: 'include' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const type = r.headers.get('content-type') || '';
      if (/text\/html/i.test(type)) {
        // a landing page (e.g. a supplementary-data DOI): follow its link to the actual file
        if (depth) throw new Error('web page');
        const html = await r.text(), base = r.url || url;
        const links = [...html.matchAll(/href=["']([^"']+\.(mp4|m4v|mov|webm|avi|zip|pdf|docx?)(\?[^"']*)?)["']/gi)].map(x => x[1].replace(/&amp;/g, '&'));
        const pick = links.find(l => /\.(mp4|m4v|mov|webm|avi)/i.test(l)) || links.find(l => /\.zip/i.test(l)) || links[0];
        if (!pick) throw new Error('web page');
        const next = new URL(pick, base).href;
        return Object.assign(await probeFile(next, 1), { url: next });
      }
      const rd = r.body.getReader(), first = (await rd.read()).value || new Uint8Array();
      rd.cancel().catch(() => { });
      return { type, size: +r.headers.get('content-length') || 0, head: Array.from(first.subarray(0, 64)) };
    } catch (e) { return fetchViaTab(url, null, true); }
  }
  function classify(p) {
    const h = p.head || [], str = String.fromCharCode(...h), t = (p.type || '').toLowerCase();
    if (/^video\//.test(t) || str.slice(4, 8) === 'ftyp') return { kind: 'video', ext: /quicktime/.test(t) ? 'mov' : 'mp4' };
    if (/webm/.test(t) || (h[0] === 0x1a && h[1] === 0x45)) return { kind: 'video', ext: 'webm' };
    if (/avi/.test(t) || (str.startsWith('RIFF') && str.slice(8, 11) === 'AVI')) return { kind: 'video', ext: 'avi' };
    if (/pdf/.test(t) || str.startsWith('%PDF')) return { kind: 'pdf' };
    if (/wordprocessingml/.test(t)) return { kind: 'docx' };
    if (/msword/.test(t) || (h[0] === 0xd0 && h[1] === 0xcf)) return { kind: 'doc' };
    if (/spreadsheetml|excel/.test(t)) return { kind: 'xlsx' };
    if (str.startsWith('PK') && /\[Content_Types\]|word\/|xl\/|ppt\/|docProps/.test(str)) return { kind: 'office' };   // Word/Excel/PowerPoint are zips inside
    if (/zip/.test(t) || str.startsWith('PK')) return { kind: 'zip' };
    if (/^image\/(png|jpe?g|gif)/.test(t)) return { kind: t.split('/')[1].replace('jpeg', 'jpg') };
    return { kind: 'other' };
  }

  // ---------- zip support ----------
  async function openZip(d, statusEl, target) {
    statusEl.className = 'status';
    const { buf } = await fetchBuf(d.url, (g, t) => { statusEl.textContent = progressText('Downloading', g, t); });
    statusEl.textContent = 'Unpacking…';
    const list = zipList(buf).filter(z => !/\/$/.test(z.name) && !/(^|\/)(__MACOSX\/|\._)/.test(z.name) && !(z.flags & 1));
    const out = [];
    for (const en of list) {
      const blob = await zipExtract(buf, en);
      out.push({ name: en.name, url: URL.createObjectURL(new Blob([blob], { type: mime(en.name) })), size: en.usize });
    }
    statusEl.textContent = '';
    return out;
  }
  const sizeMB = str => { const m = (str || '').match(/([\d.]+)\s*(KB|MB|GB)/i); if (!m) return NaN; const v = parseFloat(m[1]); return /KB/i.test(m[2]) ? v / 1024 : /GB/i.test(m[2]) ? v * 1024 : v; };
  const zipIsMedia = d => d.kind === 'zip' && /movie|video|\.MM\.|multimedia/i.test(d.name + ' ' + d.label);

  // Look inside a zip without downloading it: ask for its last 64 KB (the table of contents).
  async function peekZip(url) {
    try {
      const r = await fetch(url, { credentials: 'include', headers: { Range: 'bytes=-65536' } });
      if (r.status !== 206) { try { r.body && r.body.cancel(); } catch (e) { } return null; }
      return zipNamesFromTail(await r.arrayBuffer());
    } catch (e) { return null; }
  }
  const cleanZipNames = names => names.filter(n => !/\/$/.test(n) && !/(^|\/)(__MACOSX\/|\._)/.test(n));

  // movie zips get a loader card in the video grid
  function mediaZipCard(d) {
    const c = $('div', 'card loadcard idle');
    c.append($('div', '', d.label.length > 80 ? 'Supplementary multimedia' : d.label), $('div', 'muted', d.name + (d.size ? ' · ' + d.size : '')));
    const b = $('button', '', 'Load videos from this zip'), st = $('div', 'status');
    c.append(b, st);
    b.onclick = async () => {
      b.disabled = true; c.classList.remove('idle');
      try {
        const files = await openZip(d, st);
        const vids = files.filter(f => isVid(f.name));
        files.filter(f => !isVid(f.name)).forEach(f => {
          const ext = (f.name.match(/\.([a-z0-9]+)$/i) || [])[1] || '';
          if (/^(pdf|docx|png|jpe?g|gif|csv|txt)$/i.test(ext) && typeof renderDoc === 'function') {
            addZipDoc({ url: f.url, name: f.name.split('/').pop(), label: f.name.split('/').pop() + '  (from ' + d.name + ')', kind: ext.toLowerCase(), size: MB(f.size) });
          } else { const a = $('a', '', 'Extra file: ' + f.name); a.href = f.url; a.download = f.name.split('/').pop(); c.append(a); }
        });
        vids.forEach(f => grid.insertBefore(videoCard(f.url, '', f.name.split('/').pop()), c));
        if (!vids.length) st.textContent = 'No videos inside this zip.';
        else if (!c.querySelector('a')) c.remove(); else { b.remove(); }
      } catch (e) {
        c.classList.add('idle'); st.className = 'status bad'; st.textContent = 'Could not download (' + e.message + '). ';
        const a = $('a', '', 'Download the zip instead'); a.href = d.url; st.append(a); b.disabled = false;
      }
    };
    grid.append(c);
    if (SET.autoZip || sizeMB(d.size) < 80) b.click();
  }
  if (SET.showVideos) D.docs.filter(zipIsMedia).forEach(d => mediaZipCard(d));
  countVids();
  if (!D.videos.length && !D.embeds.length && !(SET.showVideos && D.docs.some(zipIsMedia))) {
    main.insertBefore($('p', 'empty', 'No supplementary videos found on this page. If the journal lists them on a separate supplementary page, open that page and click Paper Reader there.'), bar);
    bar.remove();
  }

  // Videos come before Figures on the page
  const figNodes = [];
  for (let n = figH; n && n !== vidH; n = n.nextSibling) figNodes.push(n);
  figNodes.forEach(n => main.append(n));
  if (!SET.showVideos) {                 // videos switched off in Settings: no section, no link
    for (let n = vidH; n && n !== figH;) { const nx = n.nextSibling; n.remove(); n = nx; }
    const a = nav.querySelector('a[data-id="videos"]'); if (a) a.remove();
  }

  // ---------- supplementary documents ----------
  const docs = D.docs.filter(d => !SET.showVideos || !zipIsMedia(d));
  const suppH = section('', 'supp');
  let docCount = docs.length;
  const countDocs = () => { suppH.textContent = 'Supplementary documents (' + docCount + ')'; navLink('supp', 'Supplementary (' + docCount + ')'); };
  countDocs();
  const noDocs = $('p', 'empty', 'No supplementary documents found on this page.');
  if (!docs.length) main.append(noDocs);
  let autoOpened = false;

  function renderDoc(d, replaceNode) {
    const box = $('div', 'doc'), row = $('div', 'row'), body = $('div', 'body');
    body.hidden = true;
    const nm = $('div', 'name'); nm.append($('div', '', d.label)); if (d.label !== d.name) nm.append($('small', '', d.name));
    const badge = $('span', 'kind ' + d.kind, d.kind === 'office' ? 'doc' : d.kind);
    row.append(badge, nm);
    if (d.size) row.append($('span', 'muted', d.size));
    const viewable = /^(pdf|docx|office|zip|png|jpe?g|gif|tiff?|txt|csv)$/.test(d.kind);
    let loaded = false;
    const view = $('button', '', 'View');
    const open = $('a', 'btn', 'Open in tab'); open.href = d.url; open.target = '_blank';
    if (viewable) row.append(view);
    row.append(open);
    box.append(row, body);
    if (replaceNode) replaceNode.replaceWith(box); else main.append(box);

    const show = async () => {
      body.hidden = !body.hidden;
      view.textContent = body.hidden ? 'View' : 'Hide';
      if (loaded || body.hidden) return;
      loaded = true;
      const st = $('div', 'status'); body.append(st);
      try {
        if (d.kind === 'zip') {
          const files = await openZip(d, st);
          files.filter(f => isVid(f.name)).forEach(f => videoCard(f.url, '', f.name.split('/').pop()));
          const ul = $('ul', 'ziplist');
          files.forEach(f => {
            const li = $('li'); li.append($('span', '', f.name), $('span', 'muted', MB(f.size)));
            const a = $('a', 'btn', 'Save'); a.href = f.url; a.download = f.name.split('/').pop();
            if (/\.(pdf|png|jpe?g|gif|txt|csv)$/i.test(f.name) || playable(f.name)) { const o = $('a', 'btn', 'Open'); o.href = f.url; o.target = '_blank'; li.append(o); }
            li.append(a); ul.append(li);
          });
          body.append(ul);
          return;
        }
        const { buf, type } = await fetchBuf(d.url, (g, t) => { st.textContent = progressText('Downloading', g, t); });
        st.textContent = '';
        let kind = d.kind;
        if (kind === 'office') {                     // a file with no extension that is a Word/Excel/PowerPoint zip
          let names = [];
          try { names = zipList(buf).map(z => z.name); } catch (e) { }
          kind = names.some(n => n.startsWith('word/')) ? 'docx' : names.some(n => n.startsWith('xl/')) ? 'xlsx' : names.some(n => n.startsWith('ppt/')) ? 'pptx' : 'zip';
          badge.textContent = kind; badge.className = 'kind ' + kind;
          if (kind !== 'docx') {
            const ul = $('ul', 'ziplist');
            if (kind === 'zip') {
              for (const z of zipList(buf).filter(z => !/\/$/.test(z.name))) {
                const url = URL.createObjectURL(new Blob([await zipExtract(buf, z)], { type: mime(z.name) }));
                const li = $('li'); li.append($('span', '', z.name), $('span', 'muted', MB(z.usize)));
                const a = $('a', 'btn', 'Save'); a.href = url; a.download = z.name.split('/').pop(); li.append(a); ul.append(li);
              }
            } else {
              const li = $('li'); li.append($('span', '', 'This is ' + (kind === 'xlsx' ? 'an Excel spreadsheet' : 'a PowerPoint file') + ' and can\'t be shown here.'));
              const a = $('a', 'btn', 'Save'); a.href = URL.createObjectURL(new Blob([buf])); a.download = d.name + '.' + kind; li.append(a); ul.append(li);
            }
            body.append(ul);
            return;
          }
        }
        if (kind === 'pdf') {
          const fr = $('iframe', 'pdf');
          fr.src = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
          body.append(fr);
        } else if (kind === 'docx') {
          st.textContent = 'Converting Word document…';
          const res = await mammoth.convertToHtml({ arrayBuffer: buf });
          st.textContent = 'Shown as converted text. Equations and some layout may be missing; use Open in tab to get the original file.';
          st.className = 'status muted';
          const div = $('div', 'docview'); div.innerHTML = res.value; body.append(div);
        } else if (/^(png|jpe?g|gif|tiff?)$/.test(d.kind)) {
          const img = $('img'); img.style.maxWidth = '100' + '%'; img.src = URL.createObjectURL(new Blob([buf], { type: type || mime(d.name) })); body.append(img);
        } else {
          const pre = $('pre'); pre.style.whiteSpace = 'pre-wrap'; pre.textContent = new TextDecoder().decode(buf.slice(0, 2e6)); body.append(pre);
        }
      } catch (e) {
        st.className = 'status bad'; st.textContent = 'Could not load it here (' + e.message + '). Use Open in tab.';
        if (d.kind === 'pdf') { const fr = $('iframe', 'pdf'); fr.src = d.url; body.append(fr); }
      }
    };
    view.onclick = show;
    if (!autoOpened && /^(pdf|docx|office)$/.test(d.kind)) { autoOpened = true; show(); }
    return { box, show };
  }

  function addZipDoc(d) {
    if (main.contains(noDocs)) noDocs.remove();
    docCount++; countDocs();
    renderDoc(d);
  }
  function placeholder(label) {
    const ph = $('div', 'doc'), row = $('div', 'row');
    row.append($('span', 'kind', '…'), $('div', 'name', label));
    ph.append(row); main.append(ph);
    return ph;
  }
  function toVideoZip(d, ph, count) {
    ph.remove(); docCount--; countDocs();
    if (!docCount && !main.contains(noDocs)) suppH.after(noDocs);
    const empty = document.querySelector('#videos + p.empty'); if (empty) empty.remove();
    if (!document.querySelector('.bar')) grid.before(bar);
    mediaZipCard(Object.assign(d, { kind: 'zip', label: d.label + (count ? '  (' + count + ' video' + (count > 1 ? 's' : '') + ' inside)' : '') }));
  }
  async function zipDoc(d, ph) {
    const names = await peekZip(d.url);
    const vids = names ? cleanZipNames(names).filter(isVid) : [];
    if (vids.length) { toVideoZip(d, ph, vids.length); return; }
    const r = renderDoc(d, ph);
    // couldn't look inside (server won't send just the end): open supplementary zips anyway so their videos and PDFs show up
    if (!names && !/source.?data|code|dataset/i.test(d.label + ' ' + d.name) && (SET.autoZip || sizeMB(d.size) < 80)) r.show();
  }

  docs.forEach(d => {
    if (d.kind === 'zip') { zipDoc(d, placeholder(d.label + ' — looking inside the zip…')); return; }
    if (d.kind !== 'file') { renderDoc(d); return; }
    // no file extension (e.g. Sage "suppl1-…"): find out what it is first
    const ph = $('div', 'doc');
    const row = $('div', 'row'); row.append($('span', 'kind', '…'), $('div', 'name', d.label + ' — checking file type…'));
    ph.append(row); main.append(ph);
    probeFile(d.url).then(p => {
      if (p.url) d.url = p.url;                     // landing page resolved to the real file
      const c = classify(p);
      if (!d.size && p.size) d.size = MB(p.size);
      if (c.kind === 'video') {
        ph.remove(); docCount--; countDocs();
        if (!docCount && !main.contains(noDocs)) suppH.after(noDocs);
        const card = videoCard(d.url, d.label !== d.name ? d.label : '', /\.[a-z0-9]{2,4}$/i.test(d.name) ? d.name : d.name + '.' + c.ext, d.url);
        const empty = document.querySelector('#videos + p.empty');
        if (empty) { empty.remove(); }
        if (!document.querySelector('.bar') ) grid.before(bar);
        return card;
      }
      if (c.kind === 'zip') {
        if (/movie|video/i.test(d.label + ' ' + d.name)) { toVideoZip(d, ph, 0); return; }
        zipDoc(Object.assign(d, { kind: 'zip' }), ph);
        return;
      }
      renderDoc(Object.assign(d, { kind: c.kind === 'other' ? 'file' : c.kind }), ph);
    }).catch(() => { renderDoc(d, ph); });
  });

})();
