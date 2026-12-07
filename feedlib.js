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

  // ---------- Paper Feeds page settings (Settings › Feeds) ----------
  const FEED_OPTS = {
    keepLoaded: 3,     // articles kept fully loaded (videos and all); older ones are unloaded
    prefetch: 2,       // articles read ahead in the background
    parallel: 2,       // publisher pages read at the same time
    snapshots: 100,    // article details kept for instant reopening (a few KB each)
    keepUnread: 300,   // unread articles kept per feed after they leave the feed …
    keepDays: 90,      // … for this many days
    refreshMin: 15,
    autoRead: true,    // opening an article marks it read
    showMemory: true,
    sort: 'new',
    unreadOnly: false,
    showUnreadCounts: true,    // unread numbers next to the feeds (and in the tab title)
    showArchiveCount: true,    // how many articles are in Archive
  };
  const FEED_LIMITS = { keepLoaded: [1, 10], prefetch: [0, 6], parallel: [1, 4], snapshots: [10, 200], keepUnread: [0, 2000], keepDays: [1, 365], refreshMin: [5, 240] };

  // ---------- library proxy (EZproxy-style prefix) ----------
  const PROXY_SKIP = ['arxiv.org', 'biorxiv.org', 'medrxiv.org', 'ncbi.nlm.nih.gov', 'europepmc.org', 'mdpi.com', 'frontiersin.org',
    'plos.org', 'elifesciences.org', 'peerj.com', 'hindawi.com', 'zenodo.org', 'osf.io', 'github.com', 'researchgate.net',
    'semanticscholar.org', 'openreview.net', 'proceedings.mlr.press', 'roboticsproceedings.org',
    '10.48550', '10.1101', '10.3390', '10.3389', '10.1371', '10.7554', '10.7717', '10.5281'];
  const PROXY_DEFAULTS = { proxyOn: true, proxyPrefix: 'https://libproxy.berkeley.edu/login?qurl=', proxySkip: PROXY_SKIP.join('\n') };
  const proxyHost = p => { try { return new URL(p.proxyPrefix).hostname; } catch (e) { return ''; } };
  // The proxy's own host, or a numbered sibling it hands you over to: libproxy.usc.edu sends you to
  // login.libproxy1.usc.edu and www-nature-com.libproxy1.usc.edu. Returns that base host, or ''.
  function proxyBase(host, p) {
    const ph = p ? proxyHost(p) : ''; if (!ph || !host) return '';
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const [first, ...rest] = ph.split('.');
    const re = new RegExp('^' + esc(first.replace(/\d+$/, '')) + '\\d*\\.' + esc(rest.join('.')) + '$', 'i');
    const l = host.toLowerCase().split('.');
    for (let i = 0; i < l.length - 1; i++) { const b = l.slice(i).join('.'); if (re.test(b)) return b; }
    return '';
  }
  // EZproxy's "You have logged in successfully" page (…/menu): you're in
  const proxyMenu = (u, p) => /^\/menu\/?$/i.test(u.pathname) && !!proxyBase(u.hostname, p);
  // EZproxy takes the address two ways: "…login?qurl=" wants it encoded, "…login?url=" wants it as is
  const proxyWrap = (prefix, url) => prefix + (/[?&]url=$/i.test(prefix) ? url : encodeURIComponent(url));
  function proxyUnwrap(prefix, url) {
    if (!prefix || !url || !url.startsWith(prefix)) return '';
    const rest = url.slice(prefix.length);
    if (/^https?:\/\//i.test(rest)) return rest;
    try { return decodeURIComponent(rest); } catch (e) { return rest; }
  }
  // the address to open for an article: through the proxy, unless it's off, already proxied, or an open site
  function proxied(url, p) {
    if (!p || !p.proxyOn || !p.proxyPrefix || !/^https?:\/\//.test(url || '')) return url;
    let u; try { u = new URL(url); } catch (e) { return url; }
    if (proxyBase(u.hostname, p)) return url;
    const doi = (/doi\.org\/(10\.\d+)\//.exec(url) || [])[1] || '';
    for (const raw of String(p.proxySkip || '').split(/[\s,]+/)) {
      const s = raw.trim().toLowerCase(); if (!s) continue;
      if (/^10\.\d+$/.test(s) ? doi === s : (u.hostname === s || u.hostname.endsWith('.' + s))) return url;
    }
    return proxyWrap(p.proxyPrefix, url);
  }
  // a page asking you to sign in to the library (the proxy's own login, or the campus sign-in it sends you to)
  function isSignin(url, p) {
    let u; try { u = new URL(url); } catch (e) { return false; }
    if (p && proxyMenu(u, p)) return false;
    const base = p ? proxyBase(u.hostname, p) : '';
    return (base && u.hostname === base) || /(^|\.)(auth|login|idp|sso|cas|shib|shibboleth|signin)[.-]/i.test(u.hostname) ||
      /\/(cas\/login|idp\/|saml2?\/|shibboleth|sso\/|login\b)/i.test(u.pathname) && !!p && !(base && u.hostname !== base);
  }
  // a page through the proxy (a publisher page, or its "logged in" menu): you're signed in
  function isProxied(url, p) {
    let u; try { u = new URL(url); } catch (e) { return false; }
    const base = proxyBase(u.hostname, p);
    return !!base && u.hostname !== base && !isSignin(url, p);
  }
  // ieeexplore-ieee-org.libproxy.berkeley.edu → ieeexplore.ieee.org (EZproxy proxy-by-hostname)
  function unproxiedHost(url, p) {
    let h; try { h = new URL(url).hostname; } catch (e) { return ''; }
    const base = proxyBase(h, p); if (!base || h === base) return h;
    return h.slice(0, -(base.length + 1)).replace(/--/g, '\0').replace(/-/g, '.').replace(/\0/g, '-');
  }
  // an empty page through the proxy: little text, nothing found
  const proxyBlank = (d, p) => !!(d && p && p.proxyOn && d.textLen != null && d.textLen < 200 && !(d.abstract || []).length && !(d.figures || []).length &&
    isProxied(d.url, p));
  // add sites / DOI prefixes to "don't use the proxy for"
  async function skipProxyFor(entries) {
    const p = await chrome.storage.sync.get(PROXY_DEFAULTS);
    const have = String(p.proxySkip || '').split(/\s+/).filter(Boolean);
    for (const e of entries) if (e && !have.includes(e)) have.push(e);
    await chrome.storage.sync.set({ proxySkip: have.join('\n') });
  }
  // signed in to the proxy? 'in' | 'out' | 'unknown' — asks the proxy for a tiny file it should serve when signed in
  async function proxyStatus(p) {
    if (!p || !p.proxyOn || !p.proxyPrefix) return 'off';
    try {
      const r = await fetch(proxyWrap(p.proxyPrefix, 'https://www.nature.com/robots.txt'), { credentials: 'include', cache: 'no-store' });
      if (isSignin(r.url, p)) return 'out';                // login.libproxy… is the sign-in, not a proxied page
      if (isProxied(r.url, p)) return 'in';
      return 'unknown';
    } catch (e) { return 'unknown'; }
  }

  // ---------- short journal names for article cards ----------
  const SHORT = {
    'science robotics': 'Sci Rob', 'science': 'Science', 'nature': 'Nature', 'science advances': 'Sci Adv',
    'nature communications': 'Nat Commun', 'proceedings of the national academy of sciences': 'PNAS',
    'proceedings of the national academy of sciences of the united states of america': 'PNAS', 'pnas': 'PNAS',
    'nature machine intelligence': 'Nat Mach Intell', 'nature biomedical engineering': 'Nat Biomed Eng',
    'science translational medicine': 'Sci Transl Med', 'nature materials': 'Nat Mater', 'nature electronics': 'Nat Electron',
    'nature nanotechnology': 'Nat Nanotech', 'nature reviews materials': 'Nat Rev Mater', 'nature reviews bioengineering': 'Nat Rev Bioeng',
    'advanced materials': 'Adv Mater', 'advanced science': 'Adv Sci', 'advanced functional materials': 'Adv Funct Mater',
    'advanced intelligent systems': 'Adv Intell Syst', 'advanced materials technologies': 'Adv Mater Technol',
    'small': 'Small', 'acs nano': 'ACS Nano', 'device': 'Device', 'matter': 'Matter', 'cell': 'Cell',
    'ieee robotics and automation letters': 'RA-L', 'ieee transactions on robotics': 'T-RO',
    'international journal of robotics research': 'IJRR', 'soft robotics': 'SoRo', 'npj robotics': 'npj Robot',
    'ieee transactions on medical robotics and bionics': 'T-MRB', 'ieee/asme transactions on mechatronics': 'T-Mech',
    'ieee asme transactions on mechatronics': 'T-Mech', 'ieee transactions on mechatronics': 'T-Mech',
    'ieee transactions on automation science and engineering': 'T-ASE', 'ieee robotics and automation magazine': 'RAM',
    'cyborg and bionic systems': 'Cyborg Bionic Syst', 'bioinspiration and biomimetics': 'Bioinspir Biomim',
    'journal of field robotics': 'JFR', 'autonomous robots': 'Auton Robots', 'robotics and autonomous systems': 'RAS',
    'ieee transactions on biomedical engineering': 'TBME', 'annual review of control robotics and autonomous systems': 'Annu Rev Control Robot',
    // ASME
    'journal of mechanisms and robotics': 'JMR', 'asme journal of mechanisms and robotics': 'JMR',
    'journal of mechanical design': 'JMD', 'journal of medical devices': 'J Med Devices',
    'journal of dynamic systems measurement and control': 'JDSMC', 'journal of biomechanical engineering': 'J Biomech Eng',
    'asme letters in dynamic systems and control': 'ASME LDSC', 'journal of applied mechanics': 'J Appl Mech',
    'arxiv': 'arXiv', 'biorxiv': 'bioRxiv',
  };
  const CONFERENCES = [   // matched anywhere in a proceedings / conference title
    [/international conference on robotics and automation|\bicra\b/i, 'ICRA'],
    [/intelligent robots and systems|\biros\b/i, 'IROS'], [/robotics:? science and systems/i, 'RSS'],
    [/conference on robot learning|\bcorl\b/i, 'CoRL'], [/soft robotics \(robosoft\)|robosoft/i, 'RoboSoft'],
    [/biomedical robotics and biomechatronics|\bbiorob\b/i, 'BioRob'], [/humanoid robots|humanoids/i, 'Humanoids'],
    [/international symposium on medical robotics|\bismr\b/i, 'ISMR'], [/neural information processing|neurips/i, 'NeurIPS'],
  ];
  const ABBR = { journal: 'J', international: 'Int', transactions: 'Trans', robotics: 'Robot', automation: 'Autom',
    advanced: 'Adv', materials: 'Mater', science: 'Sci', sciences: 'Sci', engineering: 'Eng', biomedical: 'Biomed',
    systems: 'Syst', intelligent: 'Intell', letters: 'Lett', communications: 'Commun', proceedings: 'Proc',
    mechanical: 'Mech', mechanics: 'Mech', mechatronics: 'Mechatron', applied: 'Appl', physics: 'Phys', chemistry: 'Chem',
    research: 'Res', review: 'Rev', reviews: 'Rev', technology: 'Technol', medicine: 'Med', medical: 'Med',
    biology: 'Biol', electronics: 'Electron', control: 'Control', dynamics: 'Dyn', design: 'Des', society: 'Soc',
    american: 'Am', national: 'Natl', academy: 'Acad', nature: 'Nat', computer: 'Comput', vision: 'Vis', learning: 'Learn' };
  const normJ = t => String(t || '').toLowerCase().replace(/&/g, 'and').replace(/\([^)]*\)/g, ' ').replace(/^the\s+/, '')
    .replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // venue: full name; given: the source's own abbreviation (Zotero's "Journal Abbr"), if any
  function shortJournal(venue, given) {
    if (!venue) return given || '';
    const n = normJ(venue);
    if (SHORT[n]) return SHORT[n];
    for (const [re, short] of CONFERENCES) if (re.test(venue)) return short;
    if (given) return given;
    if (n.split(' ').length <= 2) return venue;                       // already short
    return n.split(' ').filter(w => !/^(of|the|and|on|in|for|a|an|to)$/.test(w))
      .map(w => ABBR[w] || (w.length > 3 ? w[0].toUpperCase() + w.slice(1) : w.toUpperCase())).join(' ');
  }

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
    const venue = d.publicationTitle || d.proceedingsTitle || d.conferenceName || d.bookTitle || d.repository || d.university || '';
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = (venue ? '<p><small><i>' + esc(venue) + '</i></small></p>' : '') + (d.abstractNote ? '<p>' + esc(d.abstractNote) + '</p>' : '');
    const pub = doi ? 'https://doi.org/' + doi : (d.url || '');
    return {
      id: 'zotero:' + lib + '/' + x.key, feed: feedId, title: (d.title || '(untitled)').replace(/\s+/g, ' '),
      link: d.url || pub, html, date: Date.parse(d.dateAdded) || 0,
      authors: authors.slice(0, 8).join(', ') + (authors.length > 8 ? ' et al.' : ''), thumb: '', pub: pub || d.url || '',
      venue: venue || d.conferenceName || '', venueShort: d.journalAbbreviation || '', published: d.date || '',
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
  // The stored file of an attachment: { blob, name, kind: 'pdf' | 'html' | 'other', urls: [blob URLs to free later] }.
  // A saved web page comes with its images and styles (from the same zip), so it shows as it was saved.
  async function storedFile(att, c) {
    const r = await fetch(davBase(c) + '/zotero/' + att.key + '.zip', { headers: { Authorization: davAuth(c) } });
    if (r.status === 401) throw new Error('your WebDAV login was refused');
    if (r.status === 404) throw new Error('the file isn\'t in your WebDAV storage yet (has Zotero synced it?)');
    if (!r.ok) throw new Error('WebDAV ' + r.status);
    const buf = await r.arrayBuffer(), list = zipList(buf).filter(z => !/\/$/.test(z.name));
    if (!list.length) throw new Error('the stored zip is empty');
    const pdf = list.find(z => /\.pdf$/i.test(z.name));
    if (pdf) return { blob: new Blob([await zipExtract(buf, pdf)], { type: 'application/pdf' }), name: pdf.name, kind: 'pdf', urls: [] };
    const isHtml = z => /\.(x?html?|xht)$/i.test(z.name);
    const main = list.find(z => att.name && z.name === att.name && isHtml(z)) || list.find(z => isHtml(z) && !z.name.includes('/')) || list.find(isHtml);
    if (!main) { const z = list[0]; return { blob: await zipExtract(buf, z), name: z.name, kind: 'other', urls: [] }; }
    return Object.assign(await snapshot(buf, list, main), { name: main.name, kind: 'html' });
  }
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    css: 'text/css', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', js: 'text/javascript' };
  async function snapshot(buf, list, main) {
    const urls = [], byName = {};
    const dirOf = n => n.includes('/') ? n.slice(0, n.lastIndexOf('/') + 1) : '';
    const resolve = (from, ref) => {                       // a relative path inside the zip → entry name
      if (!ref || /^(data|blob|https?|mailto|javascript|#)/i.test(ref)) return null;
      try { return decodeURIComponent(new URL(ref.split(/[?#]/)[0], 'z://x/' + dirOf(from)).pathname.slice(1)); } catch (e) { return null; }
    };
    const blobOf = async (name, seen = new Set()) => {
      if (byName[name]) return byName[name];
      const z = list.find(x => x.name === name); if (!z || seen.has(name)) return null;
      seen.add(name);
      const ext = (name.split('.').pop() || '').toLowerCase();
      let b = await zipExtract(buf, z);
      if (ext === 'css') b = new Blob([await cssUrls(await b.text(), name, seen)], { type: 'text/css' });
      else b = new Blob([b], { type: MIME[ext] || 'application/octet-stream' });
      // data: URLs, since the page shows in a sandboxed frame that can't read this page's blob: URLs
      const u = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(b); });
      byName[name] = u;
      return u;
    };
    const cssUrls = async (css, from, seen) => {
      const out = []; let last = 0;
      for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const n = resolve(from, m[2]), u = n && await blobOf(n, seen);
        out.push(css.slice(last, m.index), u ? 'url("' + u + '")' : m[0]); last = m.index + m[0].length;
      }
      return out.join('') + css.slice(last);
    };
    const html = await (await zipExtract(buf, main)).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, noscript, base, meta[http-equiv]').forEach(e => e.remove());
    for (const el of doc.querySelectorAll('[src], link[href], [srcset], [poster], image, use')) {
      for (const attr of ['src', 'href', 'poster', 'xlink:href']) {
        if (attr === 'href' && el.tagName !== 'LINK' && el.tagName.toLowerCase() !== 'image' && el.tagName.toLowerCase() !== 'use') continue;
        const v = el.getAttribute(attr), n = resolve(main.name, v), u = n && await blobOf(n);
        if (u) el.setAttribute(attr, u);
      }
      const ss = el.getAttribute('srcset');
      if (ss) {
        const parts = [];
        for (const p of ss.split(',')) { const [ref, ...rest] = p.trim().split(/\s+/); const n = resolve(main.name, ref), u = n && await blobOf(n); parts.push([u || ref, ...rest].join(' ')); }
        el.setAttribute('srcset', parts.join(', '));
      }
    }
    for (const st of doc.querySelectorAll('style')) st.textContent = await cssUrls(st.textContent, main.name, new Set());
    for (const el of doc.querySelectorAll('[style]')) el.setAttribute('style', await cssUrls(el.getAttribute('style'), main.name, new Set()));
    const out = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
    const page = URL.createObjectURL(new Blob([out], { type: 'text/html' })); urls.push(page);
    return { blob: new Blob([out], { type: 'text/html' }), url: page, urls };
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

  return { looksDir, parseDir, fetchDir, allFeeds, visibleFeeds, isZotero, checkKey, collections, descendants, shortJournal,
    FEED_OPTS, FEED_LIMITS, PROXY_DEFAULTS, proxied, proxyWrap, proxyUnwrap, unproxiedHost, proxyBlank, skipProxyFor, isSignin, isProxied, proxyBase, proxyStatus, proxyHost,
    zoteroFeed, WEBDAV, testWebDav, storedFile, loadState, CONFIG_KEYS };
})();
