// Paper Feeds: an Inoreader-style column view of journal feeds. Clicking an article shows the feed's own
// abstract and figures at once, while the publisher's page is read out of sight; the full reader then takes over.
(() => {
  const $ = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const byId = id => document.getElementById(id);
  const L = chrome.storage.local, S = chrome.storage.session;

  // No built-in feeds: the addresses carry a private token, and this code is public. They are kept in chrome.storage.local.
  const DEFAULT_FEEDS = [];
  // Settings of this page (Settings › Feeds), kept in chrome.storage.local "feedOpts"
  const OPTS = FeedLib.FEED_OPTS;
  const O = Object.assign({}, OPTS);
  const LIMITS = FeedLib.FEED_LIMITS;

  // sources: what you entered (feed addresses, or feed directories like robofeed's feeds.json / an OPML file);
  // feedUrls: the feeds they come to. dirs: the directories' last copy.
  let sources = [], dirs = {}, feedUrls = [], feeds = {}, current = 'all', list = [], selId = null, query = '';
  let cfg = { feedUrls: [], feedOrder: [], hiddenFeeds: {}, feedNames: {}, zotero: {}, webdav: {}, dirs: {} };   // set on Manage feeds
  let readIds = {}, archived = {}, starred = {}, feedNames = {};   // feedNames: url → your own name for it      // id → time; archived/starred also keep a copy of the article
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
      return { id, feed: url, title: txt(it, 'title').replace(/\s+/g, ' '), link, html, date: d, venue: txt(it, 'source', 'category'),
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
  // ---------- feed lists, order, hidden feeds (all set on the Manage feeds page) ----------
  function expand() { cfg.dirs = dirs; cfg.feedUrls = sources; feedUrls = FeedLib.visibleFeeds(cfg); }
  const zpick = id => ((cfg.zotero || {}).picks || []).find(p => p.id === id);
  const metaOf = url => {
    for (const src of sources) { const f = dirs[src] && dirs[src].feeds.find(x => x.url === url); if (f) return f; }
    const p = zpick(url); if (p) return { title: p.name, description: 'Zotero' + (p.path && p.path !== p.name ? ' · ' + p.path : '') + (p.sub ? ' · with subcollections' : ''), journals: [] };
    return null;
  };
  async function refreshDirs() {
    let bad = 0;
    await Promise.all(sources.map(async src => {
      if (!FeedLib.looksDir(src) && !dirs[src]) return;
      try {
        const d = await FeedLib.fetchDir(src);
        if (!d) return;                                          // a plain feed after all
        dirs[src] = d; await L.set({ ['dir:' + src]: d });
      } catch (e) { bad++; if (dirs[src]) dirs[src].error = e.message; }
    }));
    expand();
    return bad;
  }

  async function refresh() {
    if (!sources.length && !((cfg.zotero || {}).picks || []).length) return;
    byId('status').textContent = 'Refreshing…';
    let bad = await refreshDirs();
    await Promise.all(feedUrls.map(async url => {
      try {
        if (FeedLib.isZotero(url)) {                 // a Zotero collection: shows exactly what's in it now
          const pick = zpick(url);
          if (!pick || !cfg.zotero.key) throw new Error('Zotero isn\'t connected (Settings › Zotero)');
          const f = await FeedLib.zoteroFeed(pick, cfg.zotero.key, feeds[url]);
          f.fetched = Date.now();
          feeds[url] = f; await L.set({ ['feed:' + url]: f });
          return;
        }
        const r = await fetch(url, { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const f = parseFeed(await r.text(), url);
        f.fetched = Date.now();
        // A feed only lists its newest articles. Unread ones that drop off are kept (up to keepUnread per feed,
        // for keepDays); read and archived ones go once they leave the feed (starred and archived keep their own copy).
        const now = Date.now(), old = (feeds[url] && feeds[url].items) || [], seen = {};
        for (const it of old) seen[it.id] = it.seen || now;
        for (const it of f.items) it.seen = seen[it.id] || now;
        const fresh = new Set(f.items.map(x => x.id));
        const kept = old.filter(it => !fresh.has(it.id) && !isRead(it.id) && !archived[it.id] && now - (it.seen || now) < O.keepDays * 864e5)
          .sort((a, b) => b.date - a.date).slice(0, O.keepUnread);
        f.items = f.items.concat(kept);
        feeds[url] = f;
        await L.set({ ['feed:' + url]: f });
      } catch (e) {
        bad++;
        feeds[url] = Object.assign(feeds[url] || { title: url, items: [] }, { error: e.message });
      }
    }));
    byId('status').textContent = bad ? bad + ' feed' + (bad > 1 ? 's' : '') + ' could not be loaded (showing the last copy).' : '';
    if (!['all', 'starred', 'archive'].includes(current) && !feedUrls.includes(current)) current = 'all';
    renderFeeds(); renderList(true);
  }

  // ---------- read / star / archive ----------
  const isRead = id => !!readIds[id];
  const copyOf = it => ({ id: it.id, feed: it.feed, title: it.title, link: it.link, html: it.html, date: it.date, authors: it.authors, thumb: it.thumb, pub: it.pub, zotero: it.zotero, venue: it.venue, venueShort: it.venueShort, published: it.published });
  let saveT = null;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const cutoff = Date.now() - 180 * 864e5;               // forget read marks after half a year
      for (const k in readIds) if (readIds[k] < cutoff) delete readIds[k];
      L.set({ readIds, archived, starred });
    }, 300);
  }
  function rowOf(id) { return byId('ilist').querySelector('.it[data-k="' + keyOf(id) + '"]'); }
  function setRead(id, v) {
    if (v) readIds[id] = Date.now(); else delete readIds[id];
    const el = rowOf(id); if (el) el.classList.toggle('read', v);
    if (id === selId) paintActions();
    renderFeeds(); save();
  }
  function setStar(it, v) {
    if (v) starred[it.id] = { t: Date.now(), item: copyOf(it) }; else delete starred[it.id];
    const el = rowOf(it.id); if (el) el.classList.toggle('star', v);
    if (it.id === selId) paintActions();
    if (current === 'starred' && !v) renderList(true);
    renderFeeds(); save();
  }
  function setArchived(it, v) {
    const i = list.findIndex(x => x.id === it.id);
    if (v) { archived[it.id] = { t: Date.now(), item: copyOf(it) }; readIds[it.id] = readIds[it.id] || Date.now(); }
    else delete archived[it.id];
    save();
    // it leaves the list it is in (archive view for unarchive, other views for archive); move on to the next one
    const wasSel = it.id === selId;
    renderFeeds(); renderList(true);
    if (wasSel) {
      const next = list[i] || list[i - 1];
      if (next) open(next); else { selId = null; showEmpty(); }
    }
    flash(v ? 'Archived. ' : 'Moved back to the feed. ', () => setArchived(it, !v));
  }
  let flashT = null;
  function flash(msg, undo) {
    const f = byId('flash'); f.textContent = msg;
    if (undo) { const u = $('a', '', 'Undo'); u.onclick = () => { f.hidden = true; undo(); }; f.append(u); }
    f.hidden = false; clearTimeout(flashT); flashT = setTimeout(() => f.hidden = true, 5000);
  }

  // ---------- left column ----------
  const shortName = url => feedNames[url] || (metaOf(url) || {}).title || (feeds[url] && feeds[url].title) || url.split('/').pop().replace(/\.xml$/, '');
  const feedItems = url => ((feeds[url] || {}).items || []).filter(x => !archived[x.id]);
  function renderFeeds() {
    const fl = byId('flist'); fl.textContent = '';
    const row = (id, name, n, err, cls) => {
      const r = $('div', 'feed' + (current === id ? ' sel' : '') + (err ? ' err' : '') + (cls ? ' ' + cls : ''));
      r.append($('span', 'nm', name), $('span', 'ct', err ? '!' : n ? String(n) : ''));   // n = null: no count
      if (err) r.title = 'Could not load: ' + err;
      r.dataset.u = id;
      r.onclick = e => {
        if (current === id && e.detail > 1) return;
        current = id; document.body.classList.remove('peek'); renderFeeds(); renderList();
      };
      fl.append(r);
    };
    const unread = url => feedItems(url).filter(x => !isRead(x.id)).length;
    const total = feedUrls.reduce((a, u) => a + unread(u), 0);
    const uc = n => O.showUnreadCounts ? n : null;
    row('all', 'All articles', uc(total));
    row('starred', '★ Starred', Object.keys(starred).length, '', 'special');
    row('archive', 'Archive', O.showArchiveCount ? Object.keys(archived).length : null, '', 'special');
    fl.append($('div', 'fsep'));
    for (const u of feedUrls) {
      row(u, shortName(u), uc(unread(u)), (feeds[u] || {}).error, FeedLib.isZotero(u) ? 'zot' : '');
      if (FeedLib.isZotero(u)) fl.lastChild.querySelector('.nm').title = 'Zotero collection';
    }
    if (!feedUrls.length) {
      const p = $('p', 'muted nofeeds', 'No feeds yet. ');
      const a = $('a', '', 'Add feeds or Zotero collections'); a.onclick = openManage; p.append(a); fl.append(p);
    }
    document.title = (total && O.showUnreadCounts ? '(' + total + ') ' : '') + 'Paper Feeds';
  }

  // ---------- middle column ----------
  function itemsNow() {
    let out;
    if (current === 'starred') out = Object.values(starred).map(x => latest(x.item));
    else if (current === 'archive') out = Object.values(archived).sort((a, b) => b.t - a.t).map(x => latest(x.item));
    else {
      const seen = new Set(); out = [];
      for (const u of (current === 'all' ? feedUrls : [current])) for (const it of feedItems(u)) if (!seen.has(it.id)) { seen.add(it.id); out.push(it); }
    }
    if (query) {
      const q = query.toLowerCase().split(/\s+/).filter(Boolean);
      out = out.filter(it => { const t = (it.title + ' ' + it.authors + ' ' + plainCached(it)).toLowerCase(); return q.every(w => t.includes(w)); });
    }
    if (current !== 'archive') out.sort((a, b) => O.sort === 'old' ? a.date - b.date : b.date - a.date);
    return out;
  }
  // the feed's current copy of an article when it still has one, else the saved copy
  function latest(copy) { for (const u of feedUrls) { const f = ((feeds[u] || {}).items || []).find(x => x.id === copy.id); if (f) return f; } return copy; }
  const plainMemo = new Map();
  function plainCached(it) { let p = plainMemo.get(it.id); if (p == null) { p = plain(it.html); plainMemo.set(it.id, p); } return p; }
  function renderList(keepRead) {
    byId('coltitle').textContent = current === 'all' ? 'All articles' : current === 'starred' ? 'Starred' : current === 'archive' ? 'Archive' : shortName(current);
    byId('markAll').hidden = current === 'archive';
    const m = metaOf(current), cd = byId('coldesc');
    cd.textContent = m && m.description ? m.description : ''; cd.hidden = !cd.textContent;
    if (m && m.journals && m.journals.length) { cd.title = 'Journals: ' + m.journals.join(', '); cd.hidden = false; if (!cd.textContent) cd.textContent = m.journals.join(', '); } else cd.title = '';
    const all = itemsNow();
    // "Unread only" keeps what was on screen when refreshing, so an article you just read doesn't vanish
    const onScreen = keepRead ? new Set(list.map(x => x.id)) : new Set();
    const filt = O.unreadOnly && current !== 'archive' && current !== 'starred';
    list = filt ? all.filter(x => !isRead(x.id) || x.id === selId || onScreen.has(x.id)) : all;
    const box = byId('ilist'), top = box.scrollTop; box.textContent = '';
    if (!list.length) box.append($('p', 'muted empty',
      query ? 'Nothing matches “' + query + '”.' : current === 'archive' ? 'Nothing archived. Archive an article (e) to hide it from your feeds; it stays here.' :
      current === 'starred' ? 'Nothing starred. Star an article (s) to keep it here.' : filt ? 'Nothing unread here.' : 'No articles yet.'));
    for (const it of list) {
      const r = $('div', 'it' + (isRead(it.id) ? ' read' : '') + (it.id === selId ? ' sel' : '') + (starred[it.id] ? ' star' : ''));
      r.dataset.k = keyOf(it.id);
      const dot = $('div', 'dot'); dot.append($('i')); dot.title = 'Mark read / unread (m)';
      dot.onclick = ev => { ev.stopPropagation(); setRead(it.id, !isRead(it.id)); };
      const bd = $('div', 'bd');
      bd.append($('div', 'ti', it.title), $('div', 'mt', cardMeta(it)));
      if (readyKeys.has(r.dataset.k)) bd.querySelector('.mt').append($('span', 'ld', ' · ready'));
      const acts = $('div', 'acts');
      const st = $('a', 'st', '★'); st.title = 'Star (s)'; st.onclick = ev => { ev.stopPropagation(); setStar(it, !starred[it.id]); };
      const ar = $('a', 'ar', archived[it.id] ? '↩' : '⤓'); ar.title = archived[it.id] ? 'Move back to the feed (e)' : 'Archive: hide from the feed (e)';
      ar.onclick = ev => { ev.stopPropagation(); setArchived(it, !archived[it.id]); };
      acts.append(st, ar);
      r.append(dot, bd);
      if (it.thumb) { const im = $('img'); im.loading = 'lazy'; im.src = it.thumb; im.alt = ''; im.onerror = () => im.remove(); r.append(im); }
      r.append(acts);
      r.onclick = () => open(it);
      box.append(r);
    }
    box.scrollTop = keepRead ? top : 0;
  }
  // "Science Robotics · Dec 4" — Zotero papers: "Science Robotics · Mar 2024 · added Dec 4"
  const thisYear = new Date().getFullYear();
  const day = t => { const d = new Date(t); return d.toLocaleDateString(undefined, d.getFullYear() === thisYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }); };
  function published(raw) {
    if (!raw) return '';
    if (/^\d{4}$/.test(raw.trim())) return raw.trim();
    const t = Date.parse(raw);
    if (isNaN(t)) return raw.trim();
    return /^\d{4}-\d{2}$/.test(raw.trim()) || !/\d{1,2}(st|nd|rd|th)?[ ,/-]|-\d{2}-\d{2}/.test(raw)
      ? new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : day(t);
  }
  function cardMeta(it) {
    const where = FeedLib.shortJournal(it.venue, it.venueShort) || shortName(it.feed);
    if (it.zotero) return [where, published(it.published), it.date ? 'added ' + day(it.date) : ''].filter(Boolean).join(' · ');
    return [where, it.date ? day(it.date) : ''].filter(Boolean).join(' · ');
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
    const bar = $('div', 'loadbar'); bar.append($('span', 'spin'), $('span', 'msg', 'Reading the publisher\'s page for figures, videos and supplements…'), $('span', 'eta'));
    const track = $('div', 'track'); track.append($('i')); bar.append(track);
    slot.lp = newProgress(it);
    const pv = $('div', 'preview'), inner = $('div', 'inner');
    let host = ''; try { host = new URL(it.pub).hostname.replace(/^www\./, ''); } catch (e) { }
    const sub = $('div', 'sub', [shortName(it.feed), it.date ? new Date(it.date).toLocaleDateString() : ''].filter(Boolean).join(' · '));
    const h = $('h1', '', it.title);
    const pubA = $('a', '', 'Publisher\'s page ↗'); pubA.href = viaProxy(it.pub); pubA.target = '_blank';
    inner.append(sub, h);
    if (it.authors) inner.append($('div', 'authors', it.authors));
    inner.append($('p', 'sub', '').appendChild(pubA).parentNode);
    const desc = $('div', 'desc'); desc.append(...sanitize(it.html).childNodes);
    inner.append(desc); pv.append(inner);
    slot.el.append(bar, pv);
    slot.bar = bar; slot.pv = pv;
  }
  // ---------- loading progress ----------
  // How far along an article is, as a bar and "about N s left". The estimate is how long this publisher took
  // the last few times (frame and background tab learned separately); steps reported by the loader push it forward.
  const DEF_TIME = { frame: 8000, tab: 15000 };
  let loadTimes = {};
  L.get({ loadTimes: {} }).then(o => { loadTimes = o.loadTimes; });
  const median = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
  const expectFor = (site, mode) => { const a = loadTimes[site + '|' + mode]; return Math.max(3000, a && a.length ? median(a) : DEF_TIME[mode]); };
  function learn(site, mode, ms) {
    if (!site || !(ms > 300) || ms > 180000) return;
    const k = site + '|' + mode, a = (loadTimes[k] || []).concat(Math.round(ms)).slice(-8);
    loadTimes[k] = a;
    const keys = Object.keys(loadTimes); if (keys.length > 300) delete loadTimes[keys[0]];
    L.set({ loadTimes });
  }
  function newProgress(it) { const now = Date.now(); return { site: siteOf(viaProxy(it.pub)), t0: now, step: 'page', stepAt: now, mode: 'frame', modeAt: now, base: 0, p: 0 }; }
  function setStep(slot, step) {
    const lp = slot.lp; if (!lp || lp.step === step) return;
    const now = Date.now();
    if (step === 'tab' && lp.mode !== 'tab') { lp.mode = 'tab'; lp.modeAt = now; lp.p = lp.base = Math.min(lp.p, 35); }   // starting over in a tab: the bar steps back
    lp.step = step; lp.stepAt = now;
  }
  const FLOOR = { page: 0, finishing: .55, reading: .8, tab: 0 };   // share of the way each step means
  const secs = ms => { const s = Math.round(ms / 1000); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; };
  function paintProgress(slot) {
    const lp = slot.lp, bar = slot.bar; if (!lp || !bar || !bar.querySelector('.track') || /\bbad\b/.test(bar.className)) return;
    const now = Date.now(), eta = bar.querySelector('.eta'), fill = bar.querySelector('.track i');
    if (lp.step === 'signin') { bar.classList.add('paused'); eta.textContent = 'paused'; return; }
    bar.classList.remove('paused');
    const queued = jobs.findIndex(j => j.key === slot.key);
    if (queued >= 0 && !running.has(slot.key)) {               // still waiting its turn
      bar.querySelector('.msg').textContent = 'Waiting for ' + (running.size || 1) + ' other article' + ((running.size || 1) > 1 ? 's' : '') + ' to finish loading…';
      eta.textContent = secs(now - lp.t0); fill.style.width = '2%'; return;
    }
    const est = expectFor(lp.site, lp.mode), t = now - lp.modeAt;
    const span = 96 - lp.base;
    let p = lp.base + span * (1 - Math.exp(-2 * t / est));     // ~86% of the way by the usual time, then slows down
    p = Math.max(p, lp.base + span * (FLOOR[lp.step] || 0));
    lp.p = Math.max(lp.p, Math.min(p, 96));
    fill.style.width = lp.p.toFixed(1) + '%';
    const left = est - t;
    eta.textContent = left > 1500 ? 'about ' + secs(left) + ' left' : t > est * 1.4 && t > 5000 ? 'slower than usual · ' + secs(now - lp.t0) : 'almost done · ' + secs(now - lp.t0);
    eta.title = 'This publisher usually takes about ' + secs(est) + (lp.mode === 'tab' ? ' in a background tab' : '') + '.';
  }
  setInterval(() => { for (const sl of slots) if (!sl.el.hidden && sl.bar && sl.lp) paintProgress(sl); }, 250);
  // when each article's reading started (for learning how long publishers take)
  const loadStart = {};

  const STEP = { page: 'Waiting for the publisher\'s page to load…', finishing: 'Publisher\'s page is up, letting it finish…', reading: 'Reading figures, videos and supplements…', signin: 'Waiting for you to sign in to the library…', tab: 'This publisher doesn\'t open invisibly; reading it in a background tab…' };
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
  // Your own PDF from Zotero's file storage, when there is one and WebDAV is set up
  const hasPdf = it => !!(it && it.zotero && it.zotero.att && cfg.webdav && cfg.webdav.user);
  const pdfFirst = it => hasPdf(it) && !/\/\/(dx\.)?doi\.org\//.test(it.pub || '');    // no DOI: no publisher page to read
  const notArticle = v => !v || !v.title;               // the linked page isn't a paper (the toolbar button would be grey)
  // what a finished read shows: your saved copy, a note about an empty proxy page, or the reader
  function show(slot, it, v) {
    if (FeedLib.proxyBlank(v, P)) return proxyEmpty(slot, it, v);
    if (hasPdf(it) && notArticle(v)) return showPdf(slot, 'The linked page isn\'t an article.');
    showFull(slot, v);
  }
  // The library proxy sent back an empty page (IEEE Xplore does this sometimes): say so, and offer a way round
  function proxyEmpty(slot, it, v) {
    if (hasPdf(it)) return showPdf(slot, 'The library proxy sent an empty page.');
    const host = FeedLib.unproxiedHost(v.url, P) || 'this site';
    const m = feedFallback(slot, it), bar = slot.bar;
    m.append('The library proxy sent back an empty page for ' + host + ' (this happens with some publishers, IEEE Xplore especially). Below is what the feed provides. ');
    const direct = $('a', '', 'Read it without the proxy');
    direct.onclick = async () => { bar.className = 'loadbar'; m.textContent = STEP.page; slot.lp = newProgress(it); await S.remove(slot.key); load(it, true, true); };
    const doi = (/doi\.org\/(10\.\d+)\//.exec(it.pub || '') || [])[1];
    const always = $('a', '', 'Always skip the proxy for ' + host);
    always.title = 'Adds ' + [host, doi].filter(Boolean).join(' and ') + ' to Settings › Library proxy';
    always.onclick = async () => { await FeedLib.skipProxyFor([host !== 'this site' && host, doi]); direct.onclick(); };
    const tab = $('a', '', 'Open through the proxy in a tab ↗'); tab.onclick = () => openPlain(viaProxy(it.pub));
    m.append(direct, ' · ', always, ' · ', tab);
  }
  async function showPdf(slot, why) {
    if (slot.pdf) return;
    slot.pdf = true;
    if (slot.frame) { slot.frame.src = 'about:blank'; slot.frame.remove(); slot.frame = null; }
    if (slot.pv) { slot.pv.remove(); slot.pv = null; }
    if (slot.bar) slot.bar.remove();
    const bar = $('div', 'loadbar'); bar.append($('span', 'spin'), $('span', 'msg', (why ? why + ' ' : '') + 'Opening your saved copy…'));
    slot.el.append(bar); slot.bar = bar;
    try {
      const f = await FeedLib.storedFile(slot.item.zotero.att, cfg.webdav);
      slot.pdfUrls = f.urls.slice();
      const src = f.url || URL.createObjectURL(f.blob); if (!f.url) slot.pdfUrls.push(src);
      const fr = $('iframe'); fr.src = src; fr.title = f.name;
      if (f.kind === 'html') { fr.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox'); fr.className = 'snapshot'; }
      bar.remove(); slot.bar = null; slot.el.append(fr); slot.frame = fr;
    } catch (e) {
      bar.className = 'loadbar bad';
      bar.querySelector('.msg').textContent = 'Could not open your saved copy (' + e.message + '). ';
      if (slot.item.pub) { const a = $('a', '', 'Publisher\'s page ↗'); a.href = slot.item.pub; a.target = '_blank'; bar.querySelector('.msg').append(a); }
    }
  }
  // the feed's own title, authors and abstract under an error message, so the pane is never empty
  function feedFallback(slot, it) {
    if (slot.frame) { slot.frame.src = 'about:blank'; slot.frame.remove(); slot.frame = null; }
    if (!slot.pv) { if (slot.bar) slot.bar.remove(); slot.bar = null; makePreview(it, slot); }
    const m = slot.bar.querySelector('.msg'); slot.bar.className = 'loadbar bad';
    const sp = slot.bar.querySelector('.spin'); if (sp) sp.remove();
    m.textContent = '';
    return m;
  }
  const viaTheProxy = it => P.proxyOn && viaProxy(it.pub) !== it.pub;
  function slotFail(slot, it, msg) {
    if (hasPdf(it)) return showPdf(slot, 'The publisher\'s page couldn\'t be read.');
    const m = feedFallback(slot, it);
    m.append('Could not read the publisher\'s page' + (viaTheProxy(it) ? ' through the library proxy' : '') + ' (' + msg + '). Below is what the feed provides. ');
    const retry = $('a', '', 'Try again'); retry.onclick = async () => { slot.bar.className = 'loadbar'; m.textContent = STEP.page; slot.lp = newProgress(it); await S.remove(slot.key); load(it, true); };
    m.append(retry);
    if (viaTheProxy(it)) { const d = $('a', '', 'Read it without the proxy'); d.onclick = async () => { slot.bar.className = 'loadbar'; m.textContent = STEP.page; slot.lp = newProgress(it); await S.remove(slot.key); load(it, true, true); }; m.append(' · ', d); }
  }
  async function load(it, front, direct) {
    const key = keyOf(it.id);
    let idx = (await S.get('fidx')).fidx || [];
    idx = idx.filter(k => k !== key); idx.push(key);
    const keep = new Set(slots.map(s => s.key));
    const drop = idx.slice(0, Math.max(0, idx.length - O.snapshots)).filter(k => !keep.has(k));
    idx = idx.filter(k => !drop.includes(k));
    await S.set({ fidx: idx });
    if (drop.length) { S.remove(drop); drop.forEach(k => readyKeys.delete(k)); }
    const cur = (await S.get(key))[key];
    if (cur && !cur.pending && !cur.error) return cur;
    if (cur && cur.pending && !front) return null;           // already on its way
    await S.set({ [key]: { pending: true, step: 'page', title: it.title, url: it.pub } });
    enqueue(direct ? it.pub : viaProxy(it.pub), key, !!front);
    return null;
  }

  // ---------- library proxy ----------
  let P = Object.assign({}, FeedLib.PROXY_DEFAULTS), signinWait = false;
  const viaProxy = url => FeedLib.proxied(url, P);
  const unproxy = url => FeedLib.proxyUnwrap(P.proxyPrefix || '', url) || url;
  chrome.storage.sync.get(FeedLib.PROXY_DEFAULTS).then(p => { P = p; checkProxy(); });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ['proxyOn', 'proxyPrefix', 'proxySkip'].some(k => ch[k])) chrome.storage.sync.get(FeedLib.PROXY_DEFAULTS).then(p => { P = p; checkProxy(); });
    if (area === 'session' && ch.proxySignin) showSignin(ch.proxySignin.newValue);
    if (area === 'session' && ch.proxyReset && ch.proxyReset.newValue) location.reload();   // another library: start the open articles afresh
  });
  S.get('proxySignin').then(v => showSignin(v.proxySignin));
  // before reading anything in the background: are you signed in to the proxy?
  // ---- library status, at the bottom of the left column ----
  let libState = '', libChecked = 0, lastWaiting = 0;
  function paintLib(state) {
    libState = state;
    const el = byId('libstat');
    el.hidden = !P.proxyOn;
    if (!P.proxyOn) return;
    el.className = state;
    el.textContent = '';
    const dot = $('span', 'dot'), txt = $('span', 'txt', { in: 'Library: signed in', out: 'Library: signed out', checking: 'Library: checking…', unknown: 'Library: status unknown' }[state] || 'Library');
    el.append(dot, txt);
    el.title = { in: 'Signed in to the library proxy: paywalled articles open with your library\'s access. Click to check again.',
      out: 'Not signed in to the library proxy: background reads of paywalled articles wait until you sign in.',
      unknown: 'Couldn\'t tell whether you\'re signed in to the library proxy (offline?). Click to check again.', checking: '' }[state] || '';
    if (state === 'out') { const a = $('a', '', 'Sign in'); a.onclick = e => { e.stopPropagation(); chrome.runtime.sendMessage({ type: 'proxy-signin', url: '' }); }; el.append(a); }
  }
  byId('libstat').onclick = () => checkProxy(true);
  async function checkProxy(byHand) {
    if (!P.proxyOn) { showSignin(null); paintLib('off'); return; }
    paintLib('checking');
    const st = await FeedLib.proxyStatus(P);
    libChecked = Date.now();
    if (st === 'out') { const cur = (await S.get('proxySignin')).proxySignin; if (!cur) await S.set({ proxySignin: { since: Date.now(), n: 0, url: '', jobs: [] } }); }
    else if (st === 'in') { chrome.runtime.sendMessage({ type: 'proxy-ok' }).catch(() => { }); if (byHand) flash('Signed in to the library ✓'); }
    paintLib(st === 'off' ? 'off' : st);
  }
  // check again when you come back to Paper Feeds after a while (proxy sessions end after some idle time)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && P.proxyOn && Date.now() - libChecked > 20 * 60000) checkProxy(); });
  function showSignin(v) {
    const was = signinWait;
    signinWait = !!v;
    if (v) { paintLib('out'); lastWaiting = (v.n || 0); }
    else if (was && P.proxyOn) {                       // the sign-in just went through
      paintLib('in'); libChecked = Date.now();
      const n = lastWaiting + jobs.length;
      flash('Signed in to the library ✓' + (n ? ' Reading the ' + n + ' waiting article' + (n === 1 ? '' : 's') + ' now.' : ''));
    }
    let bar = byId('libbar');
    if (!v) { if (bar) bar.remove(); pump(); return; }
    if (!bar) {
      bar = $('div'); bar.id = 'libbar';
      const msg = $('span', 'msg'), go = $('button', 'go', 'Sign in'), x = $('button', 'x', 'Hide');
      go.onclick = () => chrome.runtime.sendMessage({ type: 'proxy-signin', url: (bar.v && bar.v.url) || '' });
      x.onclick = () => bar.classList.add('min');
      bar.append(msg, go, x);
      document.body.append(bar);
    }
    bar.v = v; bar.classList.remove('min');
    const waiting = (v.n || 0) + jobs.length;
    bar.querySelector('.msg').textContent = 'Library sign-in needed' + (waiting ? ': ' + waiting + ' article' + (waiting === 1 ? ' is' : 's are') + ' waiting to be read.' : '. Background reads are paused until you sign in.');
  }

  // ---------- reading publisher pages, out of sight ----------
  // First try: the publisher's page in an invisible frame inside this page. If that doesn't give the article
  // (bot checks, pages that refuse frames), the background script opens it in a collapsed tab group instead.
  const jobs = [], running = new Set(), frameInfo = {};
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
    if (signinWait) return;                                  // signed out of the library: wait (see the banner)
    while (jobs.length && (running.size < O.parallel || (jobs[0].front && running.size < O.parallel + 1))) {   // the article you opened never waits behind read-ahead
      const job = jobs.shift();
      running.add(job.key);
      readInFrame(job).finally(() => { running.delete(job.key); pump(); });
    }
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const thin = d => !d || !d.title || !(d.figures.length || (d.tables || []).length || d.videos.length || (d.docs || []).length || (d.embeds || []).length);
  // Publishers whose pages don't open in a frame (bot checks) are remembered, by DOI prefix or site,
  // so their next articles go straight to a background tab instead of waiting for the frame to fail.
  const siteOf = url => { url = unproxy(url); const m = /doi\.org\/(10\.\d+)\//.exec(url); if (m) return m[1]; try { return new URL(url).hostname; } catch (e) { return url; } };
  const BLOCK_DAYS = 14;
  async function viaTab(url, key, front, why) {
    const b = (await S.get(key))[key] || {};
    await S.set({ [key]: Object.assign({}, b, { pending: true, step: 'tab', why }) });
    chrome.runtime.sendMessage({ type: 'feed-load', url, key, front });
  }
  async function readInFrame({ url, key, front }) {
    const site = siteOf(url);
    loadStart[key] = { site, t0: Date.now() };
    const sl = slots.find(x => x.key === key); if (sl && sl.lp) { sl.lp.modeAt = sl.lp.stepAt = Date.now(); }   // its turn came: the clock starts now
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
      let frameId = null, usable = 0, challengeAt = 0, signinAt = 0;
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
        if (P.proxyOn && FeedLib.isSignin(st.url, P)) {                                // the proxy's sign-in (or a redirect through it)
          signinAt = signinAt || Date.now();
          if (Date.now() - signinAt > 2500) { why = 'signin'; break; }                // the tab decides whether you're signed out
          continue;
        }
        signinAt = 0;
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
      if (s.pdf) continue;
      if (v.error) slotFail(s, it, v.error);
      else if (v.pending) { setStep(s, v.step); if (s.bar) s.bar.querySelector('.msg').textContent = STEP[v.step] || STEP.page; paintProgress(s); }
      else show(s, it, v);
    }
    for (const k in ch) {                                    // learn how long it took
      const v = ch[k].newValue, ls = loadStart[k];
      if (!ls || !v) continue;
      if (v.pending && v.step === 'tab' && !ls.tabAt) ls.tabAt = Date.now();
      if (!v.pending) { if (!v.error) { if (ls.tabAt) learn(ls.site, 'tab', Date.now() - ls.tabAt); else learn(ls.site, 'frame', Date.now() - ls.t0); } delete loadStart[k]; }
    }
    for (const k in ch) {                                    // mark articles that are ready to open instantly
      if (k[0] !== 'f' || !ch[k].newValue || ch[k].newValue.pending || ch[k].newValue.error) continue;
      readyKeys.add(k);
      const row = byId('ilist').querySelector('.it[data-k="' + k + '"] .mt');
      if (row && !row.querySelector('.ld')) { const t = $('span', 'ld', ' · ready'); row.append(t); }
    }
  });

  // ---------- opening an article ----------
  function showEmpty() {
    for (const s of slots) if (!s.el.hidden) { s.el.hidden = true; if (s.frame) s.frame.contentWindow.postMessage('pr-pause', location.origin); }
    byId('empty').hidden = false; byId('actions').hidden = true;
  }
  async function open(it) {
    selId = it.id;
    byId('ilist').querySelectorAll('.it.sel').forEach(x => x.classList.remove('sel'));
    const row = rowOf(it.id);
    if (row) { row.classList.add('sel'); row.scrollIntoView({ block: 'nearest' }); }
    if (O.autoRead && !isRead(it.id)) setRead(it.id, true);
    byId('empty').hidden = true;
    paintActions();

    for (const s of slots) if (!s.el.hidden && s.id !== it.id) { s.el.hidden = true; if (s.frame) s.frame.contentWindow.postMessage('pr-pause', location.origin); }
    let slot = slots.find(s => s.id === it.id);
    if (slot) {
      slots.splice(slots.indexOf(slot), 1); slots.push(slot);
      slot.el.hidden = false;
      const v = (await S.get(slot.key))[slot.key];
      if (v && v.url) chrome.runtime.sendMessage({ type: 'feed-embeds', url: v.url });
    } else {
      slot = { id: it.id, key: keyOf(it.id), item: it, el: $('div', 'slot') };
      byId('slots').append(slot.el); slots.push(slot);
      if (pdfFirst(it)) { showPdf(slot); trimSlots(); return; }
      const ready = await load(it, true);
      if (ready && (FeedLib.proxyBlank(ready, P) || (hasPdf(it) && notArticle(ready)))) show(slot, it, ready);
      else if (ready) showFull(slot, ready);
      else {
        makePreview(it, slot);
        const v = (await S.get(slot.key))[slot.key];             // it may have finished meanwhile
        if (v && !v.pending && !v.error && !slot.pdf) show(slot, it, v);
      }
      trimSlots();
    }
    // read ahead
    const i = list.findIndex(x => x.id === it.id);
    let n = 0;
    for (const nx of list.slice(i + 1)) {
      if (n >= O.prefetch) break;
      if (pdfFirst(nx)) continue;                              // nothing to read ahead: it opens your PDF
      n++;
      load(nx, false);
    }
  }
  function trimSlots() {
    while (slots.length > O.keepLoaded) {                         // unload the oldest: its videos stop and memory is freed
      const old = slots.shift();
      if (old.frame) old.frame.src = 'about:blank';
      for (const u of old.pdfUrls || []) URL.revokeObjectURL(u);
      old.el.remove();
    }
  }
  const selItem = () => list.find(x => x.id === selId) || (selId && (starred[selId] || archived[selId] || {}).item) || null;

  // ---------- actions above the reader ----------
  function paintActions() {
    const it = selItem(), bar = byId('actions');
    bar.hidden = !it; if (!it) return;
    byId('aRead').textContent = isRead(it.id) ? 'Mark unread' : 'Mark read';
    byId('aStar').textContent = starred[it.id] ? '★ Starred' : '☆ Star';
    byId('aStar').classList.toggle('on', !!starred[it.id]);
    byId('aArch').textContent = archived[it.id] ? '↩ Unarchive' : '⤓ Archive';
    byId('aPdf').hidden = !(it.zotero && it.zotero.att);
    if (it.zotero && it.zotero.att) byId('aPdf').textContent = /pdf/i.test(it.zotero.att.type || 'pdf') ? 'My PDF' : 'Saved page';
  }
  byId('aRead').onclick = () => { const it = selItem(); if (it) setRead(it.id, !isRead(it.id)); };
  byId('aStar').onclick = () => { const it = selItem(); if (it) setStar(it, !starred[it.id]); };
  byId('aArch').onclick = () => { const it = selItem(); if (it) setArchived(it, !archived[it.id]); };
  byId('aPub').onclick = () => { const it = selItem(); if (it) openPlain(viaProxy(it.pub)); };
  byId('aTab').onclick = () => openReaderTab();
  byId('aPdf').onclick = () => openMyPdf();
  async function openMyPdf() {
    const it = selItem(); if (!it || !it.zotero || !it.zotero.att) return;
    const c = (await L.get({ webdav: {} })).webdav;
    if (!c.user) { flash('Set up your PDF storage first. ', openManage); return; }
    const b = byId('aPdf'), was = b.textContent; b.textContent = 'Opening…'; b.disabled = true;
    try {
      const f = await FeedLib.storedFile(it.zotero.att, c);
      const url = f.url || URL.createObjectURL(f.blob);
      chrome.tabs.create({ url });
      setTimeout(() => { URL.revokeObjectURL(url); for (const u of f.urls) URL.revokeObjectURL(u); }, 30 * 60000);
    } catch (e) { flash('Could not open your saved copy: ' + e.message); }
    finally { b.textContent = was; b.disabled = false; }
  }
  byId('aCopy').onclick = () => {
    const it = selItem(); if (!it) return;
    const doi = /doi\.org\/(10\.[^\s?#]+)/.exec(it.pub);
    navigator.clipboard.writeText(doi ? 'https://doi.org/' + decodeURIComponent(doi[1]) : it.pub).then(() => flash('Link copied.'));
  };
  async function openReaderTab() {
    const it = selItem(); if (!it) return;
    const k = keyOf(it.id), v = (await S.get(k))[k];
    if (v && !v.pending && !v.error) {                            // a copy of the details, so the tab has its own
      const nk = 'a' + Date.now() + '-feed';
      await S.set({ [nk]: v });
      chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html?k=' + nk) });
    } else chrome.tabs.create({ url: viaProxy(it.pub) });
  }

  // ---------- keys ----------
  function step(d) {
    if (!list.length) return;
    let i = list.findIndex(x => x.id === selId);
    i = i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, i + d));
    open(list[i]);
  }
  function key(k, shift) {
    const it = selItem();
    if (k === 'j' || k === 'n') step(1);
    else if (k === 'k' || k === 'p') step(-1);
    else if (k === 'm' && it) setRead(it.id, !isRead(it.id));
    else if (k === 's' && it) setStar(it, !starred[it.id]);
    else if (k === 'e' && it) setArchived(it, !archived[it.id]);
    else if (k === 'o' && it) openPlain(viaProxy(it.pub), !shift);
    else if (k === 'v' && it) openReaderTab();
    else if (k === 'f' && it && it.zotero && it.zotero.att) openMyPdf();
    else if (k === 'r') refresh();
    else if (k === '/') { byId('search').focus(); byId('search').select(); }
    else if (k === '?') byId('helpDlg').showModal();
  }
  const KEYS = /^[jkmnpsevorf\/?]$/;
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
    if (KEYS.test(e.key)) { e.preventDefault(); key(e.key, e.shiftKey); }
  });
  addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.prKey && KEYS.test(e.data.prKey)) key(e.data.prKey, e.data.shift); });

  // ---------- toolbar ----------
  byId('refresh').onclick = refresh;
  byId('unreadOnly').onchange = e => { O.unreadOnly = e.target.checked; saveOpts(); renderList(); };
  byId('sort').onclick = () => { O.sort = O.sort === 'new' ? 'old' : 'new'; saveOpts(); paintSort(); renderList(); };
  const paintSort = () => { byId('sort').textContent = O.sort === 'new' ? 'Newest ↓' : 'Oldest ↓'; };
  let qT = null;
  byId('search').oninput = e => { clearTimeout(qT); qT = setTimeout(() => { query = e.target.value.trim(); renderList(); }, 150); };
  byId('search').onkeydown = e => { if (e.key === 'Escape') { e.target.value = ''; query = ''; renderList(); e.target.blur(); } };
  byId('markAll').onclick = () => {
    const ids = list.filter(it => !isRead(it.id)).map(it => it.id);
    if (!ids.length) return;
    const t = Date.now(); for (const id of ids) readIds[id] = t;
    save(); renderFeeds(); renderList(true);
    flash(ids.length + ' marked read. ', () => { for (const id of ids) delete readIds[id]; save(); renderFeeds(); renderList(true); });
  };
  byId('openSettings').onclick = () => openSettings();
  // Pages you open from here are for reading as they are: mark the tab so auto-open leaves it alone
  // (the mark is set before the page loads, and is used up by the first article page in that tab).
  async function openPlain(url, active = true) {
    const t = await chrome.tabs.create({ url: 'about:blank', active });
    try { await chrome.storage.session.set({ ['noauto:' + t.id]: Date.now() }); } catch (e) { }
    await chrome.tabs.update(t.id, { url });
    return t;
  }

  // links to web pages: open them through openPlain (new tab, or ⌘/Ctrl/middle-click for a background tab)
  const linkClick = ev => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href^="http"]');
    if (!a || ev.defaultPrevented || ev.button > 1) return;
    const bg = ev.metaKey || ev.ctrlKey || ev.button === 1;
    if (!bg && a.target !== '_blank' && a.onclick) return;
    ev.preventDefault();
    openPlain(a.href, !bg);
  };
  document.addEventListener('click', linkClick, true);
  document.addEventListener('auxclick', linkClick, true);
  function openManage() { openSettingsTab('feeds'); }
  // Settings is one page with tabs: reuse an open Settings tab
  async function openSettingsTab(tab) {
    const base = chrome.runtime.getURL('options.html');
    const [t] = await chrome.tabs.query({ url: base + '*' });
    if (t) { await chrome.tabs.update(t.id, { url: base + '#' + tab, active: true }); chrome.windows.update(t.windowId, { focused: true }).catch(() => { }); }
    else chrome.tabs.create({ url: base + '#' + tab });
  }

  byId('helpBtn').onclick = () => byId('helpDlg').showModal();

  // Manage feeds (in another tab) changed something: follow along
  chrome.storage.onChanged.addListener(async (ch, area) => {
    if (area !== 'local' || !Object.keys(ch).some(k => FeedLib.CONFIG_KEYS.includes(k))) return;
    const before = JSON.stringify([sources, ((cfg.zotero || {}).picks || []).map(p => [p.id, p.sub]), (cfg.zotero || {}).key]);
    await loadConfig();
    const fc = await L.get(feedUrls.filter(u => !feeds[u]).map(u => 'feed:' + u));
    for (const u of feedUrls) if (!feeds[u] && fc['feed:' + u]) feeds[u] = fc['feed:' + u];
    if (!['all', 'starred', 'archive'].includes(current) && !feedUrls.includes(current)) current = 'all';
    renderFeeds(); renderList(true);
    const after = JSON.stringify([sources, ((cfg.zotero || {}).picks || []).map(p => [p.id, p.sub]), (cfg.zotero || {}).key]);
    if (before !== after || feedUrls.some(u => !feeds[u])) refresh();   // new feeds or collections: load them
  });
  async function loadConfig() {
    cfg = await FeedLib.loadState();
    sources = cfg.feedUrls; feedNames = cfg.feedNames;
    for (const k in dirs) if (!sources.includes(k)) delete dirs[k];
    for (const k in cfg.dirs) if (!dirs[k]) dirs[k] = cfg.dirs[k];
    expand();
  }

  // ---------- settings of this page ----------
  const saveOpts = () => L.set({ feedOpts: O });
  function openSettings() { openSettingsTab('feeds'); }
  chrome.storage.onChanged.addListener((ch, area) => {      // changed in Settings › Feeds
    if (area !== 'local' || !ch.feedOpts || !ch.feedOpts.newValue) return;
    const n = ch.feedOpts.newValue;
    if (JSON.stringify(Object.assign({}, O, n)) === JSON.stringify(O)) return;
    Object.assign(O, n); applyOpts(); trimSlots(); pump(); renderFeeds(); renderList();
  });
  let refreshTimer = null;
  function applyOpts() {
    byId('mem').hidden = !O.showMemory;
    byId('unreadOnly').checked = O.unreadOnly; paintSort();
    clearInterval(refreshTimer); refreshTimer = setInterval(refresh, O.refreshMin * 60000);
    memory();
  }

  // ---------- memory panel ----------
  const MBs = n => n < 1048576 ? Math.round(n / 1024) + ' KB' : n >= 1048576 * 1024 ? (n / 1073741824).toFixed(1) + ' GB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  async function memory() {
    const box = byId('mem'); if (!box || !O.showMemory) return;
    let files = 0, videos = 0;
    for (const s of slots) {
      try { const m = s.frame && s.frame.contentWindow.prMemory && s.frame.contentWindow.prMemory(); if (m) { files += m.files; videos += m.videos; } } catch (e) { }
    }
    const heap = performance.memory ? performance.memory.usedJSHeapSize : 0;
    const [loc, ses] = await Promise.all([L.getBytesInUse(null), S.getBytesInUse(null)]);
    const bg = await chrome.runtime.sendMessage({ type: 'loader-status' }).catch(() => null);
    const nArt = feedUrls.reduce((a, u) => a + (((feeds[u] || {}).items) || []).length, 0);
    box.textContent = '';
    const row = (k, v, tip) => { const r = $('div', 'mrow'); r.append($('span', '', k), $('b', '', v)); if (tip) r.title = tip; box.append(r); return r; };
    const head = $('div', 'mhead', 'Memory');
    const x = $('a', 'mx', '×'); x.title = 'Hide (turn it back on in Settings › Feeds)'; x.onclick = () => { O.showMemory = false; saveOpts(); applyOpts(); };
    head.append(x); box.append(head);
    row('Articles open', slots.length + ' of ' + O.keepLoaded + ' · ' + videos + ' video' + (videos === 1 ? '' : 's'), 'Only the last ' + O.keepLoaded + ' articles you opened stay loaded (Settings › Feeds)');
    row('Files in memory', MBs(files), 'Videos unpacked from zips, PDFs and figures the open articles are holding');
    if (heap) row('Page scripts', MBs(heap), 'JavaScript memory of this page (Chrome\'s rounded figure)');
    row('Saved', MBs(loc + ses), 'Feeds (' + nArt + ' articles), stars, archive and read marks: ' + MBs(loc) + '; article details: ' + MBs(ses));
    const nbg = (bg ? bg.running + bg.queued : 0) + running.size + jobs.length;
    if (nbg) row('Reading in background', String(nbg));
    const fb = (await L.get({ frameBlocked: {} })).frameBlocked, nfb = Object.values(fb).filter(t => Date.now() - t < BLOCK_DAYS * 864e5).length;
    if (nfb) {
      const r = row('Publishers read in a tab', nfb + ' ', 'These publishers refused the invisible frame, so their articles open in a background tab straight away: ' + Object.keys(fb).join(', '));
      const fg = $('a', '', 'forget'); fg.onclick = () => L.set({ frameBlocked: {} }).then(memory); r.lastChild.append(fg);
    }
    box.append($('div', 'mtip', 'Streaming videos and the page itself aren\'t counted. Chrome\'s Task Manager (Window ▸ Task Manager) shows the full figure.'));
  }
  setInterval(memory, 3000);

  // ---------- column widths (drag the borders; remembered) ----------
  const LAY = { side: 220, col: 380 }, SIDE_MIN = 150, COL_MIN = 220, PANE_MIN = 380;
  const lay = Object.assign({}, LAY, { sideHidden: false });
  function paintLayout() {
    const w = innerWidth, narrowWin = w < 900;                       // small window: feeds fold away by themselves
    const hideSide = lay.sideHidden || narrowWin;
    const side = hideSide ? 0 : Math.max(SIDE_MIN, Math.min(lay.side, w * .3));
    const col = Math.max(COL_MIN, Math.min(lay.col, w - side - PANE_MIN));
    document.body.style.setProperty('--side', side + 'px');
    document.body.style.setProperty('--col', col + 'px');
    document.body.classList.toggle('noside', hideSide);
    document.body.classList.toggle('narrowlist', col < 320);
    document.body.classList.toggle('tinylist', col < 260);
    byId('showSide').hidden = !hideSide;
    byId('showSide').title = narrowWin && !lay.sideHidden ? 'The window is narrow: feeds are folded away. Widen it, or click to pick a feed' : 'Show the feeds';
  }
  const saveLayout = () => L.set({ layout: { side: lay.side, col: lay.col, sideHidden: lay.sideHidden } });
  function dragBorder(handle, which) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      handle.classList.add('drag'); document.body.classList.add('resizing');
      const x0 = e.clientX, w0 = which === 'side' ? lay.side : lay.col;
      const move = ev => {
        const w = w0 + ev.clientX - x0;
        if (which === 'side') { lay.sideHidden = w < SIDE_MIN - 40; lay.side = lay.sideHidden ? w0 : Math.max(SIDE_MIN, w); }   // folded: ☰ brings back the width you had
        else lay.col = Math.max(COL_MIN, w);
        paintLayout();
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.classList.remove('drag'); document.body.classList.remove('resizing'); saveLayout(); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up, { once: true });
    });
    handle.ondblclick = () => { lay[which] = LAY[which]; if (which === 'side') lay.sideHidden = false; paintLayout(); saveLayout(); };
  }
  dragBorder(byId('rsSide'), 'side'); dragBorder(byId('rsCol'), 'col');
  byId('showSide').onclick = () => {
    if (innerWidth < 900 && !lay.sideHidden) { document.body.classList.toggle('peek'); return; }   // narrow window: show over the list
    lay.sideHidden = false; if (lay.side < SIDE_MIN) lay.side = LAY.side; paintLayout(); saveLayout();
  };
  addEventListener('resize', paintLayout);
  L.get({ layout: {} }).then(r => { Object.assign(lay, r.layout); paintLayout(); });
  paintLayout();

  // ---------- start ----------
  chrome.runtime.sendMessage({ type: 'group-ensure' }).catch(() => { });   // the Paper Reader tab group, ready in this window
  (async () => {
    const st = await L.get({ readIds: {}, archived: {}, starred: {}, feedOpts: {}, feedUnreadOnly: null });
    await loadConfig();
    readIds = st.readIds; archived = st.archived; starred = st.starred;
    Object.assign(O, st.feedOpts);
    if (!st.feedOpts.optsV) { if (st.feedOpts.snapshots === 40) O.snapshots = 100; O.optsV = 2; saveOpts(); }   // the old default (40) moves to the new one
    if (st.feedUnreadOnly != null && st.feedOpts.unreadOnly == null) O.unreadOnly = st.feedUnreadOnly;   // older setting
    const cached = await L.get(feedUrls.map(u => 'feed:' + u));
    for (const u of feedUrls) if (cached['feed:' + u]) feeds[u] = cached['feed:' + u];
    applyOpts();
    renderFeeds(); renderList();
    if (!feedUrls.length) { renderList(); return; }       // nothing yet: the left column offers Manage feeds
    await refresh();
  })();
})();
