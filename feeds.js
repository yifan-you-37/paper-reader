// Paper Feeds: an Inoreader-style column view of journal feeds. Clicking an article shows the feed's own
// abstract and figures at once, while a hidden tab reads the publisher's page; the full reader then takes over.
(() => {
  const $ = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const byId = id => document.getElementById(id);
  const L = chrome.storage.local, S = chrome.storage.session;

  // No built-in feeds: the addresses carry a private token, and this code is public. They are kept in chrome.storage.local.
  const DEFAULT_FEEDS = [];
  const KEEP_LOADED = 3;        // articles kept fully loaded (videos and all); older ones are unloaded
  const PREFETCH = 2;           // articles read ahead in the background
  const KEEP_SNAPSHOTS = 40;    // article details kept in session storage
  const REFRESH_MIN = 15;
  const KEEP_UNREAD = 300;      // unread articles kept per feed after they leave the feed
  const KEEP_DAYS = 90;

  let feedUrls = [], feeds = {}, readIds = {}, current = 'all', list = [], selId = null, unreadOnly = false;
  const keyOf = id => { let h = 5381; for (let i = 0; i < id.length; i++) h = (h * 33 ^ id.charCodeAt(i)) >>> 0; return 'f' + h.toString(36) + id.length.toString(36); };

  // ---------- feeds ----------
  const txt = (el, ...names) => {
    for (const n of names) {
      const c = [...el.children].find(x => x.localName === n || x.nodeName === n);
      if (c && c.textContent.trim()) return c.textContent.trim();
    }
    return '';
  };
  function parseFeed(xml, url) {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('not a feed');
    const ch = doc.querySelector('channel, feed');
    const title = ch ? txt(ch, 'title') : url;
    const items = [...doc.querySelectorAll('item, entry')].map(it => {
      const atomLink = [...it.children].find(x => x.localName === 'link' && x.getAttribute('href') && (x.getAttribute('rel') || 'alternate') === 'alternate');
      const link = txt(it, 'link') || (atomLink ? atomLink.getAttribute('href') : '');
      const html = txt(it, 'encoded', 'description', 'content', 'summary');
      const thumbEl = [...it.getElementsByTagNameNS('*', 'thumbnail')][0] || [...it.getElementsByTagName('enclosure')].find(e => /^image\//.test(e.getAttribute('type') || ''));
      const ids = [...it.children].filter(x => /^(identifier|doi)$/.test(x.localName)).map(x => x.textContent).join(' ');
      const d = Date.parse(txt(it, 'pubDate', 'date', 'updated', 'published')) || 0;
      const id = txt(it, 'guid', 'id') || link;
      return { id, feed: url, title: txt(it, 'title').replace(/\s+/g, ' '), link, html, date: d,
        authors: [...it.children].filter(x => x.localName === 'creator' || x.localName === 'author').map(x => x.textContent.trim()).filter(Boolean).join(', '),
        thumb: thumbEl ? thumbEl.getAttribute('url') : '', pub: publisherUrl(html, ids + ' ' + id + ' ' + link, link) };
    }).filter(x => x.id && x.title);
    return { title, items };
  }
  // Where to read the article: the publisher, not the free copy the feed may link to (PMC, arXiv)
  function publisherUrl(html, idText, link) {
    const m = /<a[^>]+href="([^"]+)"[^>]*>\s*Publisher\s*</i.exec(html || '');
    if (m) return m[1].replace(/&amp;/g, '&');
    const doi = /10\.\d{4,9}\/[^\s"<>]+/.exec(decodeURIComponent(idText || ''));
    if (doi) return 'https://doi.org/' + doi[0].replace(/[.,;)]+$/, '');
    return link;
  }
  async function refresh() {
    byId('status').textContent = 'Refreshing…';
    let bad = 0;
    await Promise.all(feedUrls.map(async url => {
      try {
        const r = await fetch(url, { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const f = parseFeed(await r.text(), url);
        f.fetched = Date.now();
        // A feed only lists its newest articles. Unread ones that drop off are kept (up to KEEP_UNREAD
        // per feed, for KEEP_DAYS); read ones go once they leave the feed.
        const now = Date.now(), old = (feeds[url] && feeds[url].items) || [], seen = {};
        for (const it of old) seen[it.id] = it.seen || now;
        for (const it of f.items) it.seen = seen[it.id] || now;
        const fresh = new Set(f.items.map(x => x.id));
        const kept = old.filter(it => !fresh.has(it.id) && !isRead(it.id) && now - (it.seen || now) < KEEP_DAYS * 864e5)
          .sort((a, b) => b.date - a.date).slice(0, KEEP_UNREAD);
        f.items = f.items.concat(kept);
        feeds[url] = f;
        await L.set({ ['feed:' + url]: f });
      } catch (e) {
        bad++;
        feeds[url] = Object.assign(feeds[url] || { title: url, items: [] }, { error: e.message });
      }
    }));
    byId('status').textContent = bad ? bad + ' feed' + (bad > 1 ? 's' : '') + ' could not be loaded (showing the last copy).' : '';
    renderFeeds(); renderList(true);
  }

  // ---------- read state ----------
  const isRead = id => !!readIds[id];
  let saveT = null;
  function setRead(id, v) {
    if (v) readIds[id] = Date.now(); else delete readIds[id];
    const el = byId('ilist').querySelector('.it[data-k="' + keyOf(id) + '"]');
    if (el) el.classList.toggle('read', v);
    renderFeeds();
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const cutoff = Date.now() - 180 * 864e5;               // forget read marks after half a year
      for (const k in readIds) if (readIds[k] < cutoff) delete readIds[k];
      L.set({ readIds });
    }, 400);
  }

  // ---------- left column ----------
  const shortName = url => (feeds[url] && feeds[url].title) || url.split('/').pop().replace(/\.xml$/, '');
  function renderFeeds() {
    const fl = byId('flist'); fl.textContent = '';
    const row = (id, name, n, err) => {
      const r = $('div', 'feed' + (current === id ? ' sel' : '') + (err ? ' err' : ''));
      r.append($('span', 'nm', name), $('span', 'ct', err ? '!' : n ? String(n) : ''));
      if (err) r.title = 'Could not load: ' + err;
      r.onclick = () => { current = id; renderFeeds(); renderList(); };
      fl.append(r);
    };
    const unread = url => ((feeds[url] || {}).items || []).filter(x => !isRead(x.id)).length;
    row('all', 'All articles', feedUrls.reduce((a, u) => a + unread(u), 0));
    for (const u of feedUrls) row(u, shortName(u), unread(u), (feeds[u] || {}).error);
  }

  // ---------- middle column ----------
  function itemsNow() {
    const src = current === 'all' ? feedUrls : [current];
    const seen = new Set(), out = [];
    for (const u of src) for (const it of ((feeds[u] || {}).items || [])) if (!seen.has(it.id)) { seen.add(it.id); out.push(it); }
    return out.sort((a, b) => b.date - a.date);
  }
  function renderList(keepRead) {
    byId('coltitle').textContent = current === 'all' ? 'All articles' : shortName(current);
    const all = itemsNow();
    // "Unread only" keeps what was on screen when refreshing, so an article you just read doesn't vanish
    const onScreen = keepRead ? new Set(list.map(x => x.id)) : new Set();
    list = unreadOnly ? all.filter(x => !isRead(x.id) || x.id === selId || onScreen.has(x.id)) : all;
    const box = byId('ilist'), top = box.scrollTop; box.textContent = '';
    if (!list.length) box.append($('p', 'muted', unreadOnly ? '  Nothing unread here.' : '  No articles yet.'));
    for (const it of list) {
      const r = $('div', 'it' + (isRead(it.id) ? ' read' : '') + (it.id === selId ? ' sel' : ''));
      r.dataset.k = keyOf(it.id);
      const dot = $('div', 'dot'); dot.append($('i')); dot.title = 'Mark read / unread';
      dot.onclick = ev => { ev.stopPropagation(); setRead(it.id, !isRead(it.id)); };
      const bd = $('div', 'bd');
      const date = it.date ? new Date(it.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      bd.append($('div', 'ti', it.title), $('div', 'mt', [current === 'all' ? shortName(it.feed) : '', date, it.authors].filter(Boolean).join(' · ')));
      if (readyKeys.has(r.dataset.k)) bd.querySelector('.mt').append($('span', 'ld', ' · ready'));
      const sn = plain(it.html).slice(0, 220); if (sn) bd.append($('div', 'sn', sn));
      r.append(dot, bd);
      if (it.thumb) { const im = $('img'); im.loading = 'lazy'; im.src = it.thumb; im.alt = ''; im.onerror = () => im.remove(); r.append(im); }
      r.onclick = () => open(it);
      box.append(r);
    }
    if (keepRead) box.scrollTop = top; else box.scrollTop = 0;
  }
  function plain(html) {
    const d = new DOMParser().parseFromString(html || '', 'text/html');
    d.querySelectorAll('img,script,style').forEach(x => x.remove());
    return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // ---------- right pane: keep the last few articles loaded ----------
  const readyKeys = new Set();   // articles already read from the publisher (open instantly)
  const slots = [];            // most recent last: { id, key, el, frame }
  function sanitize(html) {
    const d = new DOMParser().parseFromString(html || '', 'text/html');
    d.querySelectorAll('script,style,iframe,object,embed,form,link,meta').forEach(x => x.remove());
    d.querySelectorAll('*').forEach(el => {
      for (const a of [...el.attributes]) if (/^on/i.test(a.name) || a.name === 'style') el.removeAttribute(a.name);
      if (el.tagName === 'A') { el.target = '_blank'; el.rel = 'noopener'; }
      if (el.tagName === 'IMG') el.loading = 'lazy';
    });
    return d.body;
  }
  function makePreview(it, slot) {
    const bar = $('div', 'loadbar'); bar.append($('span', 'spin'), $('span', 'msg', 'Reading the publisher\'s page for figures, videos and supplements…'));
    const pv = $('div', 'preview'), inner = $('div', 'inner');
    let host = ''; try { host = new URL(it.pub).hostname.replace(/^www\./, ''); } catch (e) { }
    const sub = $('div', 'sub', [shortName(it.feed), it.date ? new Date(it.date).toLocaleDateString() : ''].filter(Boolean).join(' · '));
    const h = $('h1', '', it.title);
    const pubA = $('a', '', 'Publisher\'s page ↗'); pubA.href = it.pub; pubA.target = '_blank';
    inner.append(sub, h);
    if (it.authors) inner.append($('div', 'authors', it.authors));
    inner.append($('p', 'sub', '').appendChild(pubA).parentNode);
    const desc = $('div', 'desc'); desc.append(...sanitize(it.html).childNodes);
    inner.append(desc); pv.append(inner);
    slot.el.append(bar, pv);
    slot.bar = bar; slot.pv = pv;
  }
  const STEP = { page: 'Waiting for the publisher\'s page to load…', finishing: 'Publisher\'s page is up, letting it finish…', reading: 'Reading figures, videos and supplements…', tab: 'This publisher doesn\'t open invisibly; reading it in a background tab…' };
  function showFull(slot, data) {
    if (slot.frame) return;
    chrome.runtime.sendMessage({ type: 'feed-embeds', url: data.url });
    const f = $('iframe'); f.allow = 'fullscreen; autoplay'; f.src = chrome.runtime.getURL('viewer.html?embed=1&k=' + slot.key);
    if (slot.pv) {
      f.className = 'behind';                          // swap once it has drawn, so the preview never blinks
      f.onload = () => setTimeout(() => { f.className = ''; if (slot.bar) slot.bar.remove(); if (slot.pv) slot.pv.remove(); slot.pv = slot.bar = null; }, 150);
    }
    slot.el.append(f); slot.frame = f;
  }
  function slotFail(slot, it, msg) {
    if (!slot.bar) return;
    slot.bar.className = 'loadbar bad';
    const m = slot.bar.querySelector('.msg'); m.textContent = 'Could not read the publisher\'s page (' + msg + '). ';
    const retry = $('a', '', 'Try again'); retry.onclick = () => { slot.bar.className = 'loadbar'; m.textContent = STEP.page; load(it, true); };
    m.append(retry);
  }
  async function load(it, front) {
    const key = keyOf(it.id);
    let idx = (await S.get('fidx')).fidx || [];
    idx = idx.filter(k => k !== key); idx.push(key);
    const keep = new Set(slots.map(s => s.key));
    const drop = idx.slice(0, Math.max(0, idx.length - KEEP_SNAPSHOTS)).filter(k => !keep.has(k));
    idx = idx.filter(k => !drop.includes(k));
    await S.set({ fidx: idx });
    if (drop.length) S.remove(drop);
    const cur = (await S.get(key))[key];
    if (cur && !cur.pending && !cur.error) return cur;
    if (cur && cur.pending && !front) return null;           // already on its way
    await S.set({ [key]: { pending: true, step: 'page', title: it.title, url: it.pub } });
    enqueue(it.pub, key, !!front);
    return null;
  }

  // ---------- reading publisher pages, out of sight ----------
  // First try: the publisher's page in an invisible frame inside this page. If that doesn't give the article
  // (bot checks, pages that refuse frames), the background script opens it in a collapsed tab group instead.
  const LOAD_MAX = 2, jobs = [], running = new Set(), frameInfo = {};
  chrome.runtime.onMessage.addListener((m, sender) => {      // the invisible frames report in (framefetch.js)
    if (m && m.type === 'pr-frame' && sender.tab && myTab && sender.tab.id === myTab.id)
      frameInfo[m.name] = Object.assign(m, { frameId: sender.frameId });
  });
  let myTab = null;
  function enqueue(url, key, front) {
    if (running.has(key)) return;
    const i = jobs.findIndex(j => j.key === key);
    const job = i >= 0 ? jobs.splice(i, 1)[0] : { url, key };
    job.front = job.front || front;
    if (front) jobs.unshift(job); else jobs.push(job);
    pump();
  }
  function pump() {
    while (running.size < LOAD_MAX && jobs.length) {
      const job = jobs.shift();
      running.add(job.key);
      readInFrame(job).finally(() => { running.delete(job.key); pump(); });
    }
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const thin = d => !d || !d.title || !(d.figures.length || d.videos.length || (d.docs || []).length || (d.embeds || []).length);
  // Publishers whose pages don't open in a frame (bot checks) are remembered, by DOI prefix or site,
  // so their next articles go straight to a background tab instead of waiting for the frame to fail.
  const siteOf = url => { const m = /doi\.org\/(10\.\d+)\//.exec(url); if (m) return m[1]; try { return new URL(url).hostname; } catch (e) { return url; } };
  const BLOCK_DAYS = 14;
  async function viaTab(url, key, front, why) {
    const b = (await S.get(key))[key] || {};
    await S.set({ [key]: Object.assign({}, b, { pending: true, step: 'tab', why }) });
    chrome.runtime.sendMessage({ type: 'feed-load', url, key, front });
  }
  async function readInFrame({ url, key, front }) {
    const site = siteOf(url);
    const blocked = (await L.get({ frameBlocked: {} })).frameBlocked;
    if (blocked[site] && Date.now() - blocked[site] < BLOCK_DAYS * 864e5) return viaTab(url, key, front, 'remembered');
    const base = (await S.get(key))[key] || {};
    const put = v => S.set({ [key]: Object.assign({}, base, { error: null }, v) });
    if (!myTab) myTab = await chrome.tabs.getCurrent();
    await chrome.runtime.sendMessage({ type: 'feed-embeds', url, wait: true }).catch(() => { });   // let it be framed
    const name = 'pr-load-' + Math.random().toString(36).slice(2);
    const fr = document.createElement('iframe');
    fr.name = name;
    fr.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');   // it can't navigate this page or open windows
    fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
    fr.style.cssText = 'position:fixed;left:-20000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none';
    fr.src = url;
    document.body.append(fr);
    let data = null, why = '';
    const extract = async id => {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: myTab.id, frameIds: [id] }, files: ['extract.js'], injectImmediately: true });
      return r && r.result;
    };
    try {
      await put({ pending: true, step: 'page' });
      const t0 = Date.now();
      let frameId = null, usable = 0, challengeAt = 0;
      for (;;) {
        await sleep(250);
        const st = frameInfo[name], el = Date.now() - t0;
        if (!st) { if (el > 6000) { why = 'no-response'; break; } continue; }     // the frame never reported in
        frameId = st.frameId;
        if (/just a moment|attention required|checking your browser|verify you are human/i.test(st.title)) {
          challengeAt = challengeAt || Date.now();
          if (Date.now() - challengeAt > 3000) { why = 'bot-check'; break; }       // bot checks don't pass inside a frame
          continue;
        }
        challengeAt = 0;
        if (/\/\/(dx\.)?doi\.org\//.test(st.url)) { if (el > 12000) { why = 'no-response'; break; } continue; }
        // The page's text is there once it stops "loading"; don't wait for every ad and image to finish
        if (st.rs !== 'loading') { if (++usable === 1) await put({ pending: true, step: 'finishing' }); if (usable >= 6) break; }
        if (el > 20000) break;
      }
      if (!why && frameId != null) {
        await put({ pending: true, step: 'reading' });
        data = await extract(frameId);
        if (thin(data)) { await sleep(3000); const again = await extract(frameId).catch(() => null); if (again && !thin(again)) data = again; }
        if (thin(data)) why = 'thin';
      }
    } catch (e) { data = null; why = why || 'error'; }
    fr.src = 'about:blank'; fr.remove(); delete frameInfo[name];
    if (why) {
      const remember = async () => { const b = (await L.get({ frameBlocked: {} })).frameBlocked; b[site] = Date.now(); await L.set({ frameBlocked: b }); };
      if (why === 'bot-check' || why === 'no-response') await remember();
      else if (why === 'thin') {
        // The frame loaded but the article was missing (often: no login inside a frame). If the tab then gets
        // the article, the frame was the problem: remember this publisher too.
        const l = (ch, area) => {
          const v = area === 'session' && ch[key] && ch[key].newValue;
          if (!v || v.pending) return;
          chrome.storage.onChanged.removeListener(l);
          if (!v.error && !thin(v)) remember();
        };
        chrome.storage.onChanged.addListener(l);
      }
      return viaTab(url, key, front, why);
    }
    data.tabId = null;
    await S.set({ [key]: data });
  }
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'session') return;
    for (const s of slots) {
      if (!ch[s.key] || !ch[s.key].newValue) continue;
      const v = ch[s.key].newValue, it = s.item;
      if (v.error) slotFail(s, it, v.error);
      else if (v.pending) { if (s.bar) s.bar.querySelector('.msg').textContent = STEP[v.step] || STEP.page; }
      else showFull(s, v);
    }
    for (const k in ch) {                                    // mark articles that are ready to open instantly
      if (k[0] !== 'f' || !ch[k].newValue || ch[k].newValue.pending || ch[k].newValue.error) continue;
      readyKeys.add(k);
      const row = byId('ilist').querySelector('.it[data-k="' + k + '"] .mt');
      if (row && !row.querySelector('.ld')) { const t = $('span', 'ld', ' · ready'); row.append(t); }
    }
  });

  async function open(it) {
    selId = it.id;
    byId('ilist').querySelectorAll('.it.sel').forEach(x => x.classList.remove('sel'));
    const row = byId('ilist').querySelector('.it[data-k="' + keyOf(it.id) + '"]');
    if (row) { row.classList.add('sel'); row.scrollIntoView({ block: 'nearest' }); }
    if (!isRead(it.id)) setRead(it.id, true);
    byId('empty').hidden = true;

    for (const s of slots) if (!s.el.hidden) { s.el.hidden = true; if (s.frame) s.frame.contentWindow.postMessage('pr-pause', location.origin); }
    let slot = slots.find(s => s.id === it.id);
    if (slot) {
      slots.splice(slots.indexOf(slot), 1); slots.push(slot);
      slot.el.hidden = false;
      if (slot.data) chrome.runtime.sendMessage({ type: 'feed-embeds', url: slot.data.url });
    } else {
      slot = { id: it.id, key: keyOf(it.id), item: it, el: $('div', 'slot') };
      byId('pane').append(slot.el); slots.push(slot);
      const ready = await load(it, true);
      if (ready) showFull(slot, ready);
      else {
        makePreview(it, slot);
        const v = (await S.get(slot.key))[slot.key];             // it may have finished meanwhile
        if (v && !v.pending && !v.error) showFull(slot, v);
      }
      while (slots.length > KEEP_LOADED) {                       // unload the oldest: its videos stop and memory is freed
        const old = slots.shift();
        if (old.frame) old.frame.src = 'about:blank';
        old.el.remove();
      }
    }
    // read ahead
    const i = list.findIndex(x => x.id === it.id);
    let n = 0;
    for (const nx of list.slice(i + 1)) {
      if (n >= PREFETCH) break;
      if (isRead(nx.id) && unreadOnly) continue;
      n++;
      load(nx, false);
    }
  }
  function step(d) {
    if (!list.length) return;
    let i = list.findIndex(x => x.id === selId);
    i = i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, i + d));
    open(list[i]);
  }
  function key(k, shift) {
    const it = list.find(x => x.id === selId);
    if (k === 'j' || k === 'n') step(1);
    else if (k === 'k' || k === 'p') step(-1);
    else if (k === 'm' && it) setRead(it.id, !isRead(it.id));
    else if (k === 'o' && it) chrome.tabs.create({ url: it.pub, active: !shift });
    else if (k === 'r') refresh();
  }
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || byId('feedDlg').open) return;
    if (/^[jkmnpro]$/.test(e.key)) { e.preventDefault(); key(e.key, e.shiftKey); }
  });
  addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.prKey) key(e.data.prKey, e.data.shift); });

  // ---------- toolbar ----------
  byId('refresh').onclick = refresh;
  byId('unreadOnly').onchange = e => { unreadOnly = e.target.checked; L.set({ feedUnreadOnly: unreadOnly }); renderList(); };
  byId('markAll').onclick = () => { for (const it of list) if (!isRead(it.id)) readIds[it.id] = Date.now(); L.set({ readIds }); renderFeeds(); renderList(true); };
  byId('openSettings').onclick = () => chrome.runtime.openOptionsPage();
  byId('editFeeds').onclick = () => { byId('feedText').value = feedUrls.join('\n'); byId('feedDlg').showModal(); };
  byId('feedDlg').addEventListener('close', async () => {
    if (byId('feedDlg').returnValue !== 'save') return;
    feedUrls = byId('feedText').value.split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\//.test(s));
    await L.set({ feedUrls });
    if (current !== 'all' && !feedUrls.includes(current)) current = 'all';
    renderFeeds(); refresh();
  });

  // ---------- memory panel ----------
  const MBs = n => n < 1048576 ? Math.round(n / 1024) + ' KB' : n >= 1048576 * 1024 ? (n / 1073741824).toFixed(1) + ' GB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  async function memory() {
    const box = byId('mem'); if (!box) return;
    let files = 0, videos = 0;
    for (const s of slots) {
      try { const m = s.frame && s.frame.contentWindow.prMemory && s.frame.contentWindow.prMemory(); if (m) { files += m.files; videos += m.videos; } } catch (e) { }
    }
    const heap = performance.memory ? performance.memory.usedJSHeapSize : 0;
    const [loc, ses] = await Promise.all([L.getBytesInUse(null), S.getBytesInUse(null)]);
    const bg = await chrome.runtime.sendMessage({ type: 'loader-status' }).catch(() => null);
    const nArt = feedUrls.reduce((a, u) => a + (((feeds[u] || {}).items) || []).length, 0);
    box.textContent = '';
    const row = (k, v, tip) => { const r = $('div', 'mrow'); r.append($('span', '', k), $('b', '', v)); if (tip) r.title = tip; box.append(r); };
    box.append($('div', 'mhead', 'Memory'));
    row('Articles open', slots.length + ' of ' + KEEP_LOADED + ' · ' + videos + ' video' + (videos === 1 ? '' : 's'), 'Only the last ' + KEEP_LOADED + ' articles you opened stay loaded');
    row('Files in memory', MBs(files), 'Videos unpacked from zips, PDFs and figures the open articles are holding');
    if (heap) row('Page scripts', MBs(heap), 'JavaScript memory of this page (Chrome\'s rounded figure)');
    row('Saved', MBs(loc + ses), 'Feeds (' + nArt + ' articles) and read marks: ' + MBs(loc) + '; article details: ' + MBs(ses));
    const nbg = (bg ? bg.running + bg.queued : 0) + running.size + jobs.length;
    if (nbg) row('Reading in background', String(nbg));
    const fb = (await L.get({ frameBlocked: {} })).frameBlocked, nfb = Object.values(fb).filter(t => Date.now() - t < BLOCK_DAYS * 864e5).length;
    if (nfb) {
      const r = $('div', 'mrow'); r.title = 'These publishers refused the invisible frame, so their articles open in a background tab straight away: ' + Object.keys(fb).join(', ');
      const fg = $('a', '', 'forget'); fg.onclick = () => L.set({ frameBlocked: {} }).then(memory);
      r.append($('span', '', 'Publishers read in a tab'), $('b', '', nfb + ' ')); r.lastChild.append(fg); box.append(r);
    }
    const tip = $('div', 'mtip', 'Streaming videos and the page itself aren\'t counted. Chrome\'s Task Manager (Window ▸ Task Manager) shows the full figure.');
    box.append(tip);
  }
  setInterval(memory, 3000);

  // ---------- start ----------
  (async () => {
    const st = await L.get({ feedUrls: DEFAULT_FEEDS, readIds: {}, feedUnreadOnly: false });
    feedUrls = st.feedUrls; readIds = st.readIds; unreadOnly = st.feedUnreadOnly;
    byId('unreadOnly').checked = unreadOnly;
    const cached = await L.get(feedUrls.map(u => 'feed:' + u));
    for (const u of feedUrls) if (cached['feed:' + u]) feeds[u] = cached['feed:' + u];
    renderFeeds(); renderList(); memory();
    setInterval(() => { if (feedUrls.length) refresh(); }, REFRESH_MIN * 60000);
    if (!feedUrls.length) { byId('feedText').value = ''; byId('feedDlg').showModal(); return; }   // first visit: ask for the feeds
    await refresh();
  })();
})();
