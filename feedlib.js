// Shared by the feeds page and the Manage feeds page: feed lists, feed order, Zotero collections,
// and your own PDFs from Zotero's WebDAV file storage (e.g. pCloud).
// Nothing secret is in this file: your Zotero key and WebDAV login are kept in chrome.storage.local.
const FeedLib = (() => {
  const L = chrome.storage.local;

  // ---------- feed lists (robofeed's feeds.json, OPML) ----------
  const looksDir = u => /\.(json|opml)(\?|#|$)/i.test(u);
  function parseDir(text) {
    const t = text.trim();
    if (t[0] === '{' || t[0] === '[') {
      const j = JSON.parse(t), arr = Array.isArray(j) ? j : (j.feeds || []);
      return { title: j.title || '', feeds: arr.map(f => ({ url: f.url || f.xmlUrl || f.feed_url, title: f.title || f.name || '', description: f.description || '', journals: f.journals || [] })).filter(f => f.url) };
    }
    const doc = new DOMParser().parseFromString(t, 'text/xml');
    if (!doc.querySelector('opml')) throw new Error('not a feed list');
    return { title: (doc.querySelector('head > title') || {}).textContent || '',
      feeds: [...doc.querySelectorAll('outline[xmlUrl]')].map(o => ({ url: o.getAttribute('xmlUrl'), title: o.getAttribute('title') || o.getAttribute('text') || '', description: o.getAttribute('description') || '', journals: [] })) };
  }
  // Fetch a feed list; returns null when the address turns out to be a plain feed.
  async function fetchDir(src) {
    const r = await fetch(src, { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    if (!looksDir(src) && /^\s*<(\?xml[^>]*>\s*)?(rss|feed|rdf:RDF)\b/.test(text)) return null;
    const d = parseDir(text); d.fetched = Date.now();
    return d;
  }

  // ---------- the feeds you have, in your order ----------
  // st: { feedUrls (addresses you added), dirs ({address: feed list}), zotero ({picks}), feedOrder, hiddenFeeds }
  function allFeeds(st) {
    const out = [];
    for (const src of st.feedUrls || []) for (const u of (st.dirs && st.dirs[src] ? st.dirs[src].feeds.map(f => f.url) : [src])) if (!out.includes(u)) out.push(u);
    for (const p of ((st.zotero || {}).picks || [])) if (!out.includes(p.id)) out.push(p.id);
    const order = st.feedOrder || [], pos = u => { const i = order.indexOf(u); return i < 0 ? Infinity : i; };
    return out.map((u, i) => [u, i]).sort((a, b) => (pos(a[0]) - pos(b[0])) || (a[1] - b[1])).map(x => x[0]);
  }
  const visibleFeeds = st => allFeeds(st).filter(u => !(st.hiddenFeeds || {})[u]);
  const isZotero = id => /^zotero:/.test(id);

  // ---------- Zotero web API ----------
  const ZAPI = 'https://api.zotero.org';
  async function zget(path, key, extra = {}) {
    const r = await fetch(ZAPI + path, { headers: Object.assign({ 'Zotero-API-Key': key, 'Zotero-API-Version': '3' }, extra), cache: 'no-cache' });
    if (r.status === 304) return { notModified: true, version: +r.headers.get('Last-Modified-Version') };
    if (r.status === 403) throw new Error('the key was refused (check it, or its access)');
    if (!r.ok) throw new Error('Zotero ' + r.status);
    return { json: await r.json(), version: +r.headers.get('Last-Modified-Version'), total: +r.headers.get('Total-Results') };
  }
  // Who the key belongs to and which libraries it can read: [{ lib: 'users/123' | 'groups/456', name }]
  async function checkKey(key) {
    const k = (await zget('/keys/current', key)).json;
    const libs = [];
    if (k.access && k.access.user && k.access.user.library) libs.push({ lib: 'users/' + k.userID, name: 'My Library' });
    const groupAccess = (k.access && k.access.groups) || {};
    if (Object.keys(groupAccess).length) {
      try {
        const g = (await zget('/users/' + k.userID + '/groups?limit=100', key)).json;
        for (const x of g) if (groupAccess.all || groupAccess[x.id]) libs.push({ lib: 'groups/' + x.id, name: x.data.name });
      } catch (e) { }
    }
    return { userID: k.userID, username: k.username, libs };
  }
  // Every collection of a library: [{ key, name, parent, items }]
  async function collections(lib, key) {
    const out = [];
    for (let start = 0; ; start += 100) {
      const r = await zget('/' + lib + '/collections?limit=100&start=' + start, key);
      for (const c of r.json) out.push({ key: c.key, name: c.data.name, parent: c.data.parentCollection || null, items: (c.meta || {}).numItems || 0 });
      if (r.json.length < 100 || out.length >= r.total) break;
    }
    return out;
  }
  const descendants = (all, key) => { const out = [key]; for (let i = 0; i < out.length; i++) for (const c of all) if (c.parent === out[i]) out.push(c.key); return out; };
  // The newest papers of one collection, plus their stored attachments (for the PDF button).
  // prev: the last result for this collection, reused when Zotero says nothing changed.
  async function collectionItems(lib, coll, key, prev) {
    const base = '/' + lib + '/collections/' + coll;
    const top = await zget(base + '/items/top?format=json&limit=100&sort=dateAdded&direction=desc', key,
      prev && prev.v ? { 'If-Modified-Since-Version': String(prev.v) } : {});
    if (top.notModified) return prev;
    const items = top.json.filter(x => !/^(note|attachment|annotation)$/.test(x.data.itemType));
    const atts = {};                                   // parent item → its stored PDF (or other file)
    for (let start = 0; start < 300; start += 100) {
      const a = await zget(base + '/items?itemType=attachment&format=json&limit=100&start=' + start, key);
      for (const x of a.json) {
        const d = x.data;
        if (!d.parentItem || !/^imported_(file|url)$/.test(d.linkMode)) continue;   // only files Zotero stores (WebDAV)
        const best = atts[d.parentItem];
        if (!best || (d.contentType === 'application/pdf' && best.type !== 'application/pdf')) atts[d.parentItem] = { key: d.key, type: d.contentType, name: d.filename };
      }
      if (a.json.length < 100) break;
    }
    return { v: top.version, items, atts };
  }
  function toItem(x, lib, feedId, att) {
    const d = x.data;
    const doi = (d.DOI || (/\bDOI:\s*(10\.\S+)/i.exec(d.extra || '') || [])[1] || '').trim();
    const authors = (d.creators || []).filter(c => c.creatorType === 'author' || !c.creatorType)
      .map(c => c.name || [c.firstName, c.lastName].filter(Boolean).join(' ')).filter(Boolean);
    const venue = d.publicationTitle || d.proceedingsTitle || d.bookTitle || d.repository || d.university || '';
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = (venue ? '<p><small><i>' + esc(venue) + '</i></small></p>' : '') + (d.abstractNote ? '<p>' + esc(d.abstractNote) + '</p>' : '');
    const pub = doi ? 'https://doi.org/' + doi : (d.url || '');
    return {
      id: 'zotero:' + lib + '/' + x.key, feed: feedId, title: (d.title || '(untitled)').replace(/\s+/g, ' '),
      link: d.url || pub, html, date: Date.parse(d.dateAdded) || 0,
      authors: authors.slice(0, 8).join(', ') + (authors.length > 8 ? ' et al.' : ''), thumb: '', pub: pub || d.url || '',
      venue, published: d.date || '',
      zotero: { lib, key: x.key, att: att || null },
    };
  }
  // A picked collection as a feed. prev: the last copy of this feed (keeps per-collection results).
  async function zoteroFeed(pick, key, prev) {
    let colls = [pick.coll], all = null;
    if (pick.sub) { all = await collections(pick.lib, key); colls = descendants(all, pick.coll); }
    const parts = {}, old = (prev && prev.zparts) || {};
    for (const c of colls) parts[c] = await collectionItems(pick.lib, c, key, old[c]);
    const seen = new Set(), items = [];
    for (const c of colls) for (const x of parts[c].items) {
      if (seen.has(x.key)) continue; seen.add(x.key);
      items.push(toItem(x, pick.lib, pick.id, parts[c].atts[x.key]));
    }
    items.sort((a, b) => b.date - a.date);
    return { title: pick.name, items, zparts: parts };
  }

  // ---------- your PDFs from Zotero's WebDAV file storage ----------
  // Zotero keeps each stored file as <WebDAV address>/zotero/<attachment key>.zip
  const WEBDAV = { us: 'https://webdav.pcloud.com', eu: 'https://ewebdav.pcloud.com' };
  const davBase = c => ((c.region === 'custom' ? c.url : WEBDAV[c.region || 'us']) || '').replace(/\/+$/, '').replace(/\/zotero$/, '');
  function davAuth(c) {
    const bytes = new TextEncoder().encode((c.user || '') + ':' + (c.pass || ''));
    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
    return 'Basic ' + btoa(bin);
  }
  async function testWebDav(c) {
    const r = await fetch(davBase(c) + '/zotero/', { method: 'PROPFIND', headers: { Authorization: davAuth(c), Depth: '0' } });
    if (r.status === 401) throw new Error('login refused');
    if (r.status === 404) throw new Error('no "zotero" folder there (is this the address Zotero syncs to?)');
    if (!(r.status === 207 || r.ok)) throw new Error('WebDAV ' + r.status);
    return true;
  }
  // The stored file of an attachment, as a Blob (PDFs come out of Zotero's zip)
  async function storedFile(att, c) {
    const r = await fetch(davBase(c) + '/zotero/' + att.key + '.zip', { headers: { Authorization: davAuth(c) } });
    if (r.status === 401) throw new Error('your WebDAV login was refused');
    if (r.status === 404) throw new Error('the file isn\'t in your WebDAV storage yet (has Zotero synced it?)');
    if (!r.ok) throw new Error('WebDAV ' + r.status);
    const buf = await r.arrayBuffer(), list = zipList(buf);
    const en = list.find(z => /\.pdf$/i.test(z.name)) || list.find(z => !/\/$/.test(z.name));
    if (!en) throw new Error('the stored zip is empty');
    const blob = await zipExtract(buf, en);
    return { blob: /\.pdf$/i.test(en.name) ? new Blob([blob], { type: 'application/pdf' }) : blob, name: en.name };
  }

  // Everything both pages need from storage, in one read
  async function loadState() {
    const st = await L.get({ feedUrls: [], feedOrder: [], hiddenFeeds: {}, feedNames: {}, zotero: {}, webdav: {} });
    const dc = await L.get(st.feedUrls.map(u => 'dir:' + u));
    st.dirs = {};
    for (const u of st.feedUrls) if (dc['dir:' + u]) st.dirs[u] = dc['dir:' + u];
    return st;
  }
  const CONFIG_KEYS = ['feedUrls', 'feedOrder', 'hiddenFeeds', 'feedNames', 'zotero', 'webdav'];

  return { looksDir, parseDir, fetchDir, allFeeds, visibleFeeds, isZotero, checkKey, collections, descendants,
    zoteroFeed, WEBDAV, testWebDav, storedFile, loadState, CONFIG_KEYS };
})();
