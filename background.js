const DEFAULTS = { theme: 'system', autoOpen: false, autoOpenMode: 'replace', autoAggregator: true, autoZip: false, playAllStart: 5 };
const settings = () => chrome.storage.sync.get(DEFAULTS);
const PROXY_DEFAULTS = { proxyOn: true, proxyPrefix: 'https://libproxy.berkeley.edu/login?qurl=' };
let proxyCache = null;
const proxySettings = async () => proxyCache || (proxyCache = await chrome.storage.sync.get(PROXY_DEFAULTS));
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && (ch.proxyOn || ch.proxyPrefix)) proxyCache = null; });
// EZproxy takes the address two ways: "…login?qurl=" wants it encoded, "…login?url=" wants it as is
const proxyWrap = (prefix, url) => prefix + (/[?&]url=$/i.test(prefix) ? url : encodeURIComponent(url));
function proxyUnwrap(prefix, url) {
  if (!prefix || !url || !url.startsWith(prefix)) return '';
  const rest = url.slice(prefix.length);
  if (/^https?:\/\//i.test(rest)) return rest;
  try { return decodeURIComponent(rest); } catch (e) { return rest; }
}
// A new proxy (another library): forget everything read through the old one (saved article details hold its
// addresses, so reopening them would land on the old library's sign-in) and any reads waiting for its sign-in.
chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'sync' || !ch.proxyPrefix) return;
  let oldHost = ''; try { oldHost = new URL(ch.proxyPrefix.oldValue || PROXY_DEFAULTS.proxyPrefix).hostname; } catch (e) { }
  let newHost = ''; try { newHost = new URL(ch.proxyPrefix.newValue || '').hostname; } catch (e) { }
  if (!oldHost || oldHost === newHost) return;
  signin.paused.splice(0); signin.tab = null;
  const all = await S.get(null), drop = ['proxySignin'];
  const [first, ...rest] = oldHost.split('.');
  const oldRe = new RegExp(first.replace(/\d+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\d*\\.' + rest.join('.').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  for (const [k, v] of Object.entries(all)) if (k !== 'proxySignin' && oldRe.test(JSON.stringify(v || ''))) drop.push(k);
  await S.remove(drop);
  await S.set({ proxyReset: Date.now() });                      // Paper Feeds reloads on this
});
// The proxy's own host, or a numbered sibling it hands you over to (libproxy.usc.edu → login.libproxy1.usc.edu,
// www-nature-com.libproxy1.usc.edu). Same as FeedLib.proxyBase. Returns that base host, or ''.
function proxyBase(host, p) {
  let ph = ''; try { ph = new URL(p.proxyPrefix).hostname; } catch (e) { return ''; }
  if (!ph || !host) return '';
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [first, ...rest] = ph.split('.');
  const re = new RegExp('^' + esc(first.replace(/\d+$/, '')) + '\\d*\\.' + esc(rest.join('.')) + '$', 'i');
  const l = host.toLowerCase().split('.');
  for (let i = 0; i < l.length - 1; i++) { const b = l.slice(i).join('.'); if (re.test(b)) return b; }
  return '';
}
// EZproxy's "You have logged in successfully" page (…/menu)
const proxyMenu = (u, p) => /^\/menu\/?$/i.test(u.pathname) && !!proxyBase(u.hostname, p);
// the library proxy's sign-in page, or the campus sign-in it sends you to (same test as FeedLib.isSignin)
function isSignin(url, p) {
  let u; try { u = new URL(url); } catch (e) { return false; }
  if (proxyMenu(u, p)) return false;
  const base = proxyBase(u.hostname, p);
  return (base && u.hostname === base) || /(^|\.)(auth|login|idp|sso|cas|shib|shibboleth|signin)[.-]/i.test(u.hostname) ||
    /\/(cas\/login|idp\/|saml2?\/|shibboleth|sso\/|login\b)/i.test(u.pathname) && !(base && u.hostname !== base);
}
// a page through the proxy (www-nature-com.libproxy…, or its "logged in" menu), not its sign-in (login.libproxy…/login)
const isProxied = (url, p) => { try { const h = new URL(url).hostname, base = proxyBase(h, p); return !!base && h !== base && !isSignin(url, p); } catch (e) { return false; } };
const S = chrome.storage.session;
const norm = u => { try { const x = new URL(u); x.hash = ''; return x.href; } catch (e) { return u; } };

// Sites that list papers but don't host the publisher's figures/videos/supplements.
const AGGREGATOR = /(^|\.)(pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov|europepmc\.org|researchgate\.net|semanticscholar\.org|scholar\.archive\.org|scite\.ai|connectedpapers\.com|x-mol\.com|ablesci\.com|dimensions\.ai|ouci\.dntb\.gov\.ua|consensus\.app|elicit\.com)$/i;
const isAggregator = u => { try { return AGGREGATOR.test(new URL(u).hostname); } catch (e) { return false; } };

function fail(tabId, msg) {
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#c33' });
  chrome.action.setBadgeText({ tabId, text: '!' });
  chrome.action.setTitle({ tabId, title: 'Paper Reader: ' + msg });
}

// ---------- toolbar button ----------
const isOwnPage = u => (u || '').startsWith(chrome.runtime.getURL(''));
chrome.action.onClicked.addListener(tab => handleClick(tab));
async function handleClick(tab) {
  if (isOwnPage(tab.url || tab.pendingUrl)) return;   // already in the reader (or settings): nothing to do
  try {
    if (isAggregator(tab.url)) {
      const doi = await findDoi(tab.id);
      if (!doi) throw new Error('could not find this paper\'s DOI on the page');
      const t = await chrome.tabs.create({ url: 'about:blank', index: tab.index + 1, openerTabId: tab.id });
      await goToPublisher(t.id, doi, 'manual');
      return;
    }
    await openViewer(tab, 'newtab');
  } catch (e) { fail(tab.id, e.message); }
}

// ---------- article pages report in (detect.js) ----------
// ---------- toolbar icon: coloured when the page has something for the reader, grey otherwise ----------
const ICON = { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' };
const GREY = { 16: 'icons/grey-16.png', 32: 'icons/grey-32.png', 48: 'icons/grey-48.png', 128: 'icons/grey-128.png' };
function showStatus(tabId, st, url) {
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  let useful, title;
  if (isAggregator(url)) {
    useful = st.article;
    title = useful ? 'Paper Reader: open this paper on the publisher\'s site' : 'Paper Reader: no paper found on this page';
  } else {
    useful = st.figures > 0 || st.tables > 0 || st.media > 0;
    const found = [st.figures ? plural(st.figures, 'figure') : '', st.tables ? plural(st.tables, 'table') : '', st.media ? 'supplementary files' : ''].filter(Boolean).join(', ');
    title = useful ? 'Paper Reader: ' + found + ' found. Click to open the reader.'
      : st.article ? 'Paper Reader: this article page shows no figures, tables or supplementary files'
        : 'Paper Reader: this doesn\'t look like an article page';
  }
  chrome.action.setIcon({ tabId, path: useful ? ICON : GREY }).catch(() => { });
  chrome.action.setTitle({ tabId, title }).catch(() => { });
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'loading' || info.status === 'complete') {
    const ext = isOwnPage(tab.url || tab.pendingUrl);
    if (info.status === 'complete' && !ext) return;  // web pages: detect.js decides once it has looked
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => { });
    // the reader and settings pages are ours: keep the icon coloured; web pages: grey until detect.js reports
    chrome.action.setIcon({ tabId, path: ext ? ICON : GREY }).catch(() => { });
    chrome.action.setTitle({ tabId, title: ext ? 'Paper Reader: you\'re in the reader' : 'Paper Reader: checking this page…' }).catch(() => { });
  }
});
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'page-status' && sender.tab) showStatus(sender.tab.id, msg, sender.tab.url);
});

const busy = new Set();     // one decision per tab at a time (a page can report in twice)
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!(msg && msg.type === 'article-page' && sender.tab)) return;
  const k = sender.tab.id + ' ' + norm(sender.tab.url);
  if (busy.has(k)) return;
  busy.add(k);
  onArticlePage(sender.tab, msg).catch(e => fail(sender.tab.id, e.message)).finally(() => busy.delete(k));
});

async function onArticlePage(tab, st) {
  const id = tab.id, url = norm(tab.url);
  const worthIt = !!st && (st.figures > 0 || st.tables > 0 || st.media > 0);       // the icon would be coloured
  if ((await S.get('helper:' + id))['helper:' + id]) return;          // our own background tab
  const nk = 'noauto:' + id, na = (await S.get(nk))[nk];
  if (na) {                                                              // opened from the reader or Paper Feeds: leave it as it is
    await S.remove(nk);
    if (Date.now() - na < 180000) { await S.set({ ['shown:' + id + ':' + url]: 1 }); return; }
  }
  const pk = 'pending:' + id, pending = (await S.get(pk))[pk];
  if (pending) {                                                         // we sent this tab here from PubMed etc.
    if (Date.now() - pending.t > 90000) { await S.remove(pk); return; }
    if (isAggregator(tab.url)) return;                                   // still on the way
    if (pending.how === 'auto' && !worthIt) return;                      // auto: wait for figures/supplements (later reports)
    await S.remove(pk);
    const s = await settings();
    await openViewer(tab, pending.how === 'auto' || s.autoOpen ? s.autoOpenMode : 'newtab');
    return;
  }
  const s = await settings();
  if (!s.autoOpen) return;
  const gk = 'shown:' + id + ':' + url;
  if ((await S.get(gk))[gk]) return;                                     // already shown here: back button / Original
  if (!isAggregator(tab.url) && !worthIt) return;                        // nothing to show (grey icon): leave the page alone
  await S.set({ [gk]: 1 });
  if (isAggregator(tab.url)) {
    if (!s.autoAggregator) return;
    const doi = await findDoi(id);
    if (doi) await goToPublisher(id, doi, 'auto');
    return;
  }
  await openViewer(tab, s.autoOpenMode);
}

// ---------- PubMed / ResearchGate / … → publisher ----------
async function findDoi(tabId) {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId }, func: () => {
      const m = n => { const e = document.querySelector('meta[name="' + n + '" i], meta[property="' + n + '" i]'); return e ? e.content : ''; };
      const clean = d => { let x = (d || '').trim().replace(/^(doi:\s*|https?:\/\/(dx\.)?doi\.org\/)/i, ''); try { x = decodeURIComponent(x); } catch (e) { } return x.split(/[?#\s]/)[0].replace(/[.,;)\]]+$/, ''); };
      for (const n of ['citation_doi', 'dc.identifier', 'prism.doi', 'bepress_citation_doi', 'eprints.doi']) {
        for (const e of document.querySelectorAll('meta[name="' + n + '" i], meta[property="' + n + '" i]')) {
          const d = clean(e.content);
          if (/^10\.\d{4,9}\/\S+$/.test(d)) return d;
        }
      }
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent).join(' ').match(/doi\.org\/(10\.\d{4,9}\/[^"\s]+)/i);
      if (ld) return clean(ld[1]);
      const a = document.querySelector('a[href*="doi.org/10."]');
      if (a) return clean(a.href.replace(/^.*doi\.org\//i, ''));
      const t = (document.body.innerText.match(/\bDOI:?\s*(10\.\d{4,9}\/[^\s"<>]+)/i) || [])[1];
      return t ? clean(t) : '';
    }
  });
  return r && r.result;
}
async function goToPublisher(tabId, doi, how) {
  await S.set({ ['pending:' + tabId]: { doi, how, t: Date.now() } });
  await chrome.tabs.update(tabId, { url: 'https://doi.org/' + doi });
}

// ---------- open the reader ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Wait (up to ~15 s) for the article page to be readable, then run the extractor in it.
async function extractFrom(tabId, onStep) {
  for (let i = 0; i < 50; i++) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete') break;
    let rs = 'loading';
    try { const [r] = await chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func: () => document.readyState }); rs = r.result; } catch (e) { }
    if (rs !== 'loading' && i >= 10) break;          // DOM is there and we gave it 3 s: good enough
    if (onStep) await onStep(rs === 'loading' ? 'page' : 'finishing');
    await sleep(300);
  }
  if (onStep) await onStep('reading');
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, files: ['extract.js'], injectImmediately: true });
  const data = res && res.result;
  if (!data) throw new Error('nothing found on this page');
  return data;
}
async function openViewer(tab, mode) {
  const key = 'a' + Date.now() + '-' + tab.id;
  if (mode === 'replace') {                        // the article page must stay until it has been read
    const data = await extractFrom(tab.id);
    data.tabId = null;
    await S.set({ [key]: data, ['shown:' + tab.id + ':' + norm(data.url)]: 1 });
    await allowEmbeds(tab.id, data.url);
    await chrome.tabs.update(tab.id, { url: chrome.runtime.getURL('viewer.html?k=' + key) });
  } else {                                         // open the reader at once and fill it in when the page has been read
    const base = { title: tab.title && !/^https?:/.test(tab.title) ? tab.title : '', url: tab.url };
    await S.set({ [key]: Object.assign({ pending: true, step: 'page' }, base) });
    const backUrl = chrome.runtime.getURL('back.html?to=' + encodeURIComponent(tab.url) + '&tab=' + tab.id);   // Back from the reader returns here
    const viewerId = (await chrome.tabs.create({ url: backUrl, index: tab.index + 1, openerTabId: tab.id })).id;
    for (let i = 0; i < 20; i++) {                 // let the Back page load once so it knows it was visited
      const t = await chrome.tabs.get(viewerId).catch(() => null);
      if (!t || t.status === 'complete') break;
      await sleep(50);
    }
    await allowEmbeds(viewerId, tab.url);
    await chrome.tabs.update(viewerId, { url: chrome.runtime.getURL('viewer.html?k=' + key) });
    let last = '';
    try {
      const data = await extractFrom(tab.id, async step => {
        if (step === last) return;
        last = step;
        const t = await chrome.tabs.get(tab.id).catch(() => null);
        await S.set({ [key]: Object.assign({ pending: true, step }, base, t && t.title && !/^https?:/.test(t.title) ? { title: t.title } : {}) });
      });
      data.tabId = tab.id;
      await S.set({ [key]: data });
    } catch (e) {
      await S.set({ [key]: Object.assign({ error: e.message, step: last }, base) });
    }
  }
  const old = Object.keys(await S.get(null)).filter(k => /^a\d+-/.test(k)).sort((a, b) => parseInt(b.slice(1)) - parseInt(a.slice(1))).slice(30);
  if (old.length) await S.remove(old);
}

// Video players such as Science's Cadmore refuse to be shown inside any page but the publisher's.
// Inside the reader tab only, drop their "don't embed me" headers and send the article as referrer.
async function allowEmbeds(viewerTabId, articleUrl) {
  let referer = '';
  try { referer = new URL(articleUrl).origin + '/'; } catch (e) { }
  const rules = [{
    id: viewerTabId * 2 + 1, priority: 1,
    action: { type: 'modifyHeaders', responseHeaders: [
      { header: 'x-frame-options', operation: 'remove' },
      { header: 'content-security-policy', operation: 'remove' }] },
    condition: { tabIds: [viewerTabId], resourceTypes: ['sub_frame'] }
  }];
  if (referer) rules.push({
    id: viewerTabId * 2 + 2, priority: 1,
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }] },
    condition: { tabIds: [viewerTabId], resourceTypes: ['sub_frame', 'xmlhttprequest'], excludedRequestDomains: ['githubusercontent.com'] }
  });
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map(r => r.id), addRules: rules }); } catch (e) { }
}

chrome.tabs.onRemoved.addListener(async tabId => {
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId * 2 + 1, tabId * 2 + 2] }).catch(() => { });
  const all = await S.get(null);
  const drop = Object.keys(all).filter(k => k === 'helper:' + tabId || k === 'pending:' + tabId || k === 'noauto:' + tabId || k === 'porig:' + tabId || k.startsWith('shown:' + tabId + ':'));
  if (drop.length) S.remove(drop);
});

// ---------- Feeds page: articles that can't be read in a frame ----------
// Opened as background tabs in a collapsed "Paper Reader" tab group of the feeds window, read with
// extract.js like a normal article, and closed again.
const loader = { queue: [], running: new Map() };
// ---- background tabs: one collapsed "Paper Reader" group at the start of the tab bar, always there ----
// Only papers that can't be read invisibly get a tab. That tab opens inside the collapsed group and closes when
// the paper has been read. Chrome removes a group with its last tab, so one placeholder tab (idle.html) stays in
// the group to keep it in place; you don't see it while the group is collapsed.
const IDLE = chrome.runtime.getURL('idle.html');
let groupLock = Promise.resolve();
const locked = fn => { const run = groupLock.then(fn); groupLock = run.catch(() => { }); return run; };
const isIdle = t => (t.url || t.pendingUrl || '').startsWith(IDLE);
async function readerGroup(windowId) {
  const found = (await chrome.tabGroups.query({ windowId, title: 'Paper Reader' }))[0];
  return found ? found.id : null;
}
async function placeGroup(g, windowId) {        // right after pinned tabs, collapsed
  const pinned = (await chrome.tabs.query({ windowId, pinned: true })).length;
  try { await chrome.tabGroups.move(g, { index: pinned }); } catch (e) { }
  try { await chrome.tabGroups.update(g, { collapsed: true }); } catch (e) { }
}
// the group of this window, made (with its placeholder) if it isn't there
async function ensureGroup(windowId) {
  let g = await readerGroup(windowId);
  const pinned = (await chrome.tabs.query({ windowId, pinned: true })).length;
  if (g == null) {
    const t = await chrome.tabs.create({ url: IDLE, active: false, windowId, index: pinned });
    await S.set({ ['helper:' + t.id]: 1 });
    g = await chrome.tabs.group({ tabIds: [t.id], createProperties: { windowId } });
    await chrome.tabGroups.update(g, { title: 'Paper Reader', color: 'grey', collapsed: true });
  } else if (!(await chrome.tabs.query({ windowId, groupId: g })).some(isIdle)) {
    const t = await chrome.tabs.create({ url: IDLE, active: false, windowId, index: pinned });
    await S.set({ ['helper:' + t.id]: 1 });
    await chrome.tabs.group({ groupId: g, tabIds: [t.id] });
  }
  await placeGroup(g, windowId);
  return g;
}
// a tab for reading one paper, opened inside the collapsed group
function acquireTab(windowId, url) {
  return locked(async () => {
    if (windowId == null) windowId = (await chrome.windows.getLastFocused()).id;
    const g = await ensureGroup(windowId);
    const inGroup = await chrome.tabs.query({ windowId, groupId: g });
    const at = Math.max(...inGroup.map(t => t.index)) + 1;              // next to the others, inside the group
    const t = await chrome.tabs.create({ url: 'about:blank', active: false, windowId, index: at });
    await S.set({ ['helper:' + t.id]: 1 });                              // auto-open leaves it alone
    await chrome.tabs.group({ groupId: g, tabIds: [t.id] });
    try { await chrome.tabGroups.update(g, { collapsed: true }); } catch (e) { }
    await chrome.tabs.update(t.id, { url });
    return t.id;
  });
}
// done with it: close it (the placeholder keeps the group)
async function releaseTab(tabId) {
  try { const t = await chrome.tabs.get(tabId); if (isIdle(t)) return; } catch (e) { return; }
  chrome.tabs.remove(tabId).catch(() => { });
}
// the reader tab borrows a tab when a file can only be fetched from the publisher's own page
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return;
  if (msg.type === 'pool-acquire') { acquireTab(sender.tab ? sender.tab.windowId : null, msg.url).then(id => reply({ tabId: id }), e => reply({ error: e.message })); return true; }
  if (msg.type === 'pool-release') releaseTab(msg.tabId);
  if (msg.type === 'group-ensure' && sender.tab) locked(async () => {             // Paper Feeds opened: the group, then Paper Feeds right after it
    const g = await ensureGroup(sender.tab.windowId);
    const t = await chrome.tabs.get(sender.tab.id);
    if (t.pinned) return;
    const last = Math.max(...(await chrome.tabs.query({ windowId: t.windowId, groupId: g })).map(x => x.index));
    if (t.index !== last + 1) await chrome.tabs.move(t.id, { index: t.index > last ? last + 1 : last });
  }).catch(() => { });
});
// after a restart the group comes back with its placeholder: keep it at the start, collapsed
chrome.runtime.onStartup.addListener(async () => {
  for (const w of await chrome.windows.getAll()) {
    const g = await readerGroup(w.id);
    if (g == null) continue;
    for (const t of await chrome.tabs.query({ windowId: w.id, groupId: g })) {
      await S.set({ ['helper:' + t.id]: 1 });
      if (!isIdle(t)) chrome.tabs.remove(t.id).catch(() => { });       // reading tabs from before the restart
    }
    ensureGroup(w.id);
  }
});

const LOADER_MAX = 2;            // pages loading at once
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  if (msg.type === 'feed-load') feedLoad(msg.url, msg.key, msg.front, sender.tab && sender.tab.windowId);
  if (msg.type === 'proxy-signin') openSignin(msg.url, sender.tab && sender.tab.id);
  if (msg.type === 'proxy-ok') signedIn();
  if (msg.type === 'proxy-empty' && sender.tab) proxyEmptyAction(sender.tab.id, msg.act, msg.host);
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === 'feed-embeds' && sender.tab) { allowEmbeds(sender.tab.id, msg.url).then(() => reply(true)); return true; }
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === 'loader-status') { reply({ running: loader.running.size, queued: loader.queue.length }); }
});
function feedLoad(url, key, front, windowId) {
  if (loader.running.has(key)) return;
  const i = loader.queue.findIndex(q => q.key === key);
  const job = i >= 0 ? loader.queue.splice(i, 1)[0] : { url, key, windowId };
  if (front) loader.queue.unshift(job); else loader.queue.push(job);
  pumpLoader();
}
// ---- library sign-in: reads that land on the sign-in page wait here until you've signed in ----
const signin = { paused: [], tab: null };
S.get('proxySignin').then(v => { if (v.proxySignin) signin.paused = v.proxySignin.jobs || []; }).catch(() => { });   // the worker may have restarted
async function needSignin(job) {
  if (!signin.paused.some(j => j.key === job.key)) signin.paused.push(job);
  const cur = (await S.get('proxySignin')).proxySignin;
  await S.set({ proxySignin: { since: (cur && cur.since) || Date.now(), n: signin.paused.length, url: (cur && cur.url) || job.url, jobs: signin.paused } });
  chrome.action.setBadgeBackgroundColor({ color: '#c0392b' }).catch(() => { });
  chrome.action.setBadgeText({ text: '!' }).catch(() => { });
  chrome.action.setTitle({ title: 'Library sign-in needed: open Paper Feeds to sign in' }).catch(() => { });
}
async function signedIn() {
  const had = (await S.get('proxySignin')).proxySignin;
  if (!had && !signin.paused.length) return;
  if (had && had.jobs) for (const j of had.jobs) if (!signin.paused.some(x => x.key === j.key)) signin.paused.push(j);
  await S.remove('proxySignin');
  chrome.action.setBadgeText({ text: '' }).catch(() => { });
  chrome.action.setTitle({ title: 'Open this article in Paper Reader' }).catch(() => { });
  const again = signin.paused.splice(0);
  for (const j of again) feedLoad(j.url, j.key, true, j.windowId);
}
// Paper Feeds' "Sign in" button: a normal tab you can see, on the proxy's sign-in page
async function openSignin(url, fromTab) {
  const p = await proxySettings();
  const t = await chrome.tabs.create({ url: url || proxyWrap(p.proxyPrefix, 'https://www.nature.com/robots.txt'), active: true });
  signin.tab = { id: t.id, back: fromTab };
}
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'complete') return;
  const url = info.url || tab.url || '';
  const p = await proxySettings();
  if (!p.proxyOn || !isProxied(url, p)) return;                  // any page through the proxy: you're signed in
  const mine = signin.tab && signin.tab.id === tabId ? signin.tab : null;
  await signedIn();
  if (mine) {                                                     // the sign-in tab did its job: back to Paper Feeds
    signin.tab = null;
    if (mine.back) chrome.tabs.update(mine.back, { active: true }).catch(() => { });
    chrome.tabs.remove(tabId).catch(() => { });
  }
});
// ---- a page you opened through the proxy came up empty (IEEE Xplore does this): say so on the page ----
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const p = await proxySettings();
  if (!p.proxyOn || !p.proxyPrefix) return;
  if (info.url && info.url.startsWith(p.proxyPrefix)) {            // remember where it was meant to go
    const orig = proxyUnwrap(p.proxyPrefix, info.url);
    if (orig) S.set({ ['porig:' + tabId]: orig });
    return;
  }
  if (info.status !== 'complete' || !isProxied(tab.url || '', p)) return;
  if ((await S.get('helper:' + tabId))['helper:' + tabId]) return;   // background reads are handled in Paper Feeds
  await sleep(4000);                                                   // give script-heavy sites time to draw
  let t; try { t = await chrome.tabs.get(tabId); } catch (e) { return; }
  if (!isProxied(t.url || '', p)) return;
  let len = 1e9;
  try { const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ((document.body && document.body.innerText) || '').trim().length }); len = r.result; } catch (e) { return; }
  if (len >= 200) return;
  const orig = (await S.get('porig:' + tabId))['porig:' + tabId] || '';
  let host = ''; try { const h = new URL(t.url).hostname, base = proxyBase(h, p); host = h.slice(0, -(base.length + 1)).replace(/--/g, '\0').replace(/-/g, '.').replace(/\0/g, '-'); } catch (e) { }
  chrome.scripting.executeScript({ target: { tabId }, func: proxyEmptyNotice, args: [host, !!orig] }).catch(() => { });
});
// injected into the empty page: a small notice with three ways out
function proxyEmptyNotice(host, canDirect) {
  if (document.getElementById('pr-proxy-empty')) return;
  const box = document.createElement('div'); box.id = 'pr-proxy-empty';
  box.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#fff;color:#222;font:14px/1.45 system-ui,sans-serif;padding:12px 16px;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.25);max-width:560px';
  const p = document.createElement('div');
  p.textContent = 'Paper Reader: the library proxy sent back an empty page for ' + (host || 'this site') + '. Some publishers (IEEE Xplore especially) don\'t work well through the proxy.';
  const row = document.createElement('div'); row.style.cssText = 'margin-top:8px;display:flex;gap:8px;flex-wrap:wrap';
  const btn = (label, act) => { const b = document.createElement('button'); b.textContent = label; b.style.cssText = 'font:inherit;padding:4px 10px;border:1px solid #bbb;border-radius:5px;background:#f6f6f6;cursor:pointer'; b.onclick = () => chrome.runtime.sendMessage({ type: 'proxy-empty', act, host }); row.append(b); };
  if (canDirect) { btn('Open without the proxy', 'direct'); btn('Always skip the proxy for ' + (host || 'this site'), 'skip'); }
  btn('Reload', 'reload');
  const x = document.createElement('button'); x.textContent = '×'; x.title = 'Close'; x.style.cssText = 'margin-left:auto;border:0;background:none;font-size:18px;cursor:pointer;color:#666'; x.onclick = () => box.remove(); row.append(x);
  box.append(p, row); document.documentElement.append(box);
}
async function proxyEmptyAction(tabId, act, host) {
  if (act === 'reload') { chrome.tabs.reload(tabId, { bypassCache: true }).catch(() => { }); return; }
  const orig = (await S.get('porig:' + tabId))['porig:' + tabId];
  if (!orig) return;
  if (act === 'skip') {
    const doi = (/doi\.org\/(10\.\d+)\//.exec(orig) || [])[1];
    const cur = (await chrome.storage.sync.get({ proxySkip: '' })).proxySkip;
    const have = String(cur).split(/\s+/).filter(Boolean);
    for (const e of [host, doi]) if (e && !have.includes(e)) have.push(e);
    await chrome.storage.sync.set({ proxySkip: have.join('\n') });
  }
  await S.set({ ['noauto:' + tabId]: Date.now() });                 // you chose to read the publisher's page
  chrome.tabs.update(tabId, { url: orig }).catch(() => { });
}
function pumpLoader() {
  if (signin.paused.length) return;                              // wait for the library sign-in
  while (loader.running.size < LOADER_MAX && loader.queue.length) {
    const job = loader.queue.shift();
    loader.running.set(job.key, job);
    runFeedJob(job).finally(() => { loader.running.delete(job.key); pumpLoader(); });
  }
}
async function runFeedJob(job) {
  const { url, key, windowId } = job;
  const p = await proxySettings();
  const base = (await S.get(key))[key] || {};
  const put = v => S.set({ [key]: Object.assign({}, base, { error: null }, v) });
  let tabId = null;
  try {
    await put({ pending: true, step: 'tab' });
    tabId = await acquireTab(windowId, url);                // a tab from the Paper Reader group
    let signinAt = 0;
    for (let i = 0; i < 160; i++) {                          // doi.org redirects, then bot checks: wait for the real page
      const t = await chrome.tabs.get(tabId);
      if (p.proxyOn && isSignin(t.url || '', p)) {           // the library wants you to sign in: don't wait it out
        signinAt = signinAt || Date.now();
        if (Date.now() - signinAt > 1500) {
          // a sign-in page, or the proxy's own error page (e.g. a site it isn't set up for)?
          let pg = { pw: true, text: '' };
          try { const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ pw: !!document.querySelector('input[type=password]'), text: ((document.body && document.body.innerText) || '').trim().slice(0, 500) }) }); pg = r.result || pg; } catch (e) { }
          let onProxy = false; try { const h = new URL(t.url).hostname, base = proxyBase(h, p); onProxy = !!base && (h === base || /^login\./i.test(h)); } catch (e) { }
          if (onProxy && !pg.pw && pg.text && !/sign ?in|log ?in|calnet|password/i.test(pg.text))
            throw new Error('the library proxy said: ' + pg.text.split(/\n+/).filter(Boolean).slice(0, 2).join(' ').slice(0, 220));
          await put({ pending: true, step: 'signin' }); await needSignin(job); return;
        }
        await sleep(250); continue;
      }
      signinAt = 0;
      // the real page has arrived (past doi.org and any bot check); extractFrom then waits for its text, not for every ad
      if (/^https?:/.test(t.url || '') && !/\/\/(dx\.)?doi\.org\//.test(t.url) && !/just a moment|attention required|checking your browser|verify you are human/i.test(t.title || '') && (t.status === 'complete' || i > 4)) break;
      await sleep(250);
    }
    let data = await extractFrom(tabId, step => put({ pending: true, step }));
    if (!data.figures.length && !data.videos.length && !(data.docs || []).length) {   // figures may load late
      await sleep(4000);
      try { const again = await extractFrom(tabId); if (again && again.figures.length >= data.figures.length) data = again; } catch (e) { }
    }
    data.tabId = null;
    await S.set({ [key]: data });
  } catch (e) {
    await put({ pending: false, error: e.message || String(e) });
  } finally {
    if (tabId) releaseTab(tabId);                           // closes it; the group stays
  }
}

// Right-click the toolbar icon → "Open paper feeds"
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: 'feeds', title: 'Open Paper Feeds', contexts: ['action'] }, () => void chrome.runtime.lastError));
});
chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId === 'feeds') chrome.tabs.create({ url: chrome.runtime.getURL('feeds.html') });
});
