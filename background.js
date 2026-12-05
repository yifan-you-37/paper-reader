const DEFAULTS = { theme: 'system', autoOpen: false, autoOpenMode: 'replace', autoAggregator: true, autoZip: false, playAllStart: 5 };
const settings = () => chrome.storage.sync.get(DEFAULTS);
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
    useful = st.figures > 0 || st.media > 0;
    const found = [st.figures ? plural(st.figures, 'figure') : '', st.media ? 'supplementary files' : ''].filter(Boolean).join(', ');
    title = useful ? 'Paper Reader: ' + found + ' found. Click to open the reader.'
      : st.article ? 'Paper Reader: this article page shows no figures or supplementary files'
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
  const worthIt = !!st && (st.figures > 0 || st.media > 0);       // the icon would be coloured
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
  const drop = Object.keys(all).filter(k => k === 'helper:' + tabId || k === 'pending:' + tabId || k === 'noauto:' + tabId || k.startsWith('shown:' + tabId + ':'));
  if (drop.length) S.remove(drop);
});

// ---------- Feeds page: articles that can't be read in a frame ----------
// Opened as background tabs in a collapsed "Paper Reader" tab group of the feeds window, read with
// extract.js like a normal article, and closed again.
const loader = { queue: [], running: new Map() };
// One "Paper Reader" tab group per window: reuse the one that's there, whoever made it.
let groupLock = Promise.resolve();
function intoReaderGroup(tabId, windowId) {
  const run = groupLock.then(async () => {
    const found = (await chrome.tabGroups.query({ windowId, title: 'Paper Reader' }))[0];
    if (found) { await chrome.tabs.group({ groupId: found.id, tabIds: [tabId] }); return found.id; }
    const g = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId } });
    await chrome.tabGroups.update(g, { title: 'Paper Reader', color: 'grey', collapsed: true });
    return g;
  });
  groupLock = run.catch(() => {});
  return run;
}

const LOADER_MAX = 2;            // pages loading at once
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  if (msg.type === 'feed-load') feedLoad(msg.url, msg.key, msg.front, sender.tab && sender.tab.windowId);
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
async function loaderTab(url, windowId) {
  const t = await chrome.tabs.create(Object.assign({ url, active: false }, windowId ? { windowId } : {}));
  try { await intoReaderGroup(t.id, t.windowId); } catch (e) { }        // tuck it into the collapsed group, out of sight
  return t.id;
}
function pumpLoader() {
  while (loader.running.size < LOADER_MAX && loader.queue.length) {
    const job = loader.queue.shift();
    loader.running.set(job.key, job);
    runFeedJob(job).finally(() => { loader.running.delete(job.key); pumpLoader(); });
  }
}
async function runFeedJob({ url, key, windowId }) {
  const base = (await S.get(key))[key] || {};
  const put = v => S.set({ [key]: Object.assign({}, base, { error: null }, v) });
  let tabId = null;
  try {
    await put({ pending: true, step: 'tab' });
    tabId = await loaderTab(url, windowId);
    await S.set({ ['helper:' + tabId]: 1 });                 // auto-open leaves it alone
    for (let i = 0; i < 160; i++) {                          // doi.org redirects, then bot checks: wait for the real page
      const t = await chrome.tabs.get(tabId);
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
    if (tabId) chrome.tabs.remove(tabId).catch(() => { });
  }
}

// Right-click the toolbar icon → "Open paper feeds"
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'feeds', title: 'Open paper feeds', contexts: ['action'] }, () => void chrome.runtime.lastError);
});
chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId === 'feeds') chrome.tabs.create({ url: chrome.runtime.getURL('feeds.html') });
});
