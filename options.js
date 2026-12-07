const DEFAULTS = { theme: 'system', autoOpen: false, autoOpenMode: 'replace', autoAggregator: true, autoZip: false, playAllStart: 5 };
const saved = document.getElementById('saved');
let t;
const flash = () => { saved.textContent = 'Saved'; clearTimeout(t); t = setTimeout(() => { saved.textContent = ''; }, 1500); };
document.getElementById('ver').textContent = chrome.runtime.getManifest().version;

// tabs: #reader, #feeds, #zotero, #proxy
const TABS = ['reader', 'feeds', 'zotero', 'proxy'];
function showTab(t) {
  if (!TABS.includes(t)) t = 'reader';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.panel').forEach(p => { p.hidden = p.dataset.panel !== t; });
  if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t);
}
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
addEventListener('hashchange', () => showTab(location.hash.slice(1)));
showTab(location.hash.slice(1));

chrome.storage.sync.get(DEFAULTS).then(s => {
  document.querySelectorAll('input[name=theme]').forEach(r => {
    r.checked = r.value === s.theme;
    r.onchange = () => { chrome.storage.sync.set({ theme: r.value }).then(flash); };
  });
  const auto = document.getElementById('autoOpen'), agg = document.getElementById('autoAggregator');
  auto.checked = s.autoOpen; agg.checked = s.autoAggregator;
  const modes = [...document.querySelectorAll('input[name=autoOpenMode]')];
  modes.forEach(r => { r.checked = r.value === s.autoOpenMode; r.onchange = () => { chrome.storage.sync.set({ autoOpenMode: r.value }).then(flash); }; });
  const sync = () => [agg, ...modes].forEach(el => { el.disabled = !auto.checked; el.closest('label').style.opacity = auto.checked ? 1 : 0.5; });
  sync();
  auto.onchange = () => { sync(); chrome.storage.sync.set({ autoOpen: auto.checked }).then(flash); };
  agg.onchange = () => { chrome.storage.sync.set({ autoAggregator: agg.checked }).then(flash); };
  const pas = document.getElementById('playAllStart');
  pas.value = s.playAllStart;
  pas.onchange = () => { const v = Math.max(0, Math.round(+pas.value || 0)); pas.value = v; chrome.storage.sync.set({ playAllStart: v }).then(flash); };
  const zip = document.getElementById('autoZip');
  zip.checked = s.autoZip;
  zip.onchange = () => { chrome.storage.sync.set({ autoZip: zip.checked }).then(flash); };
});

// library proxy
chrome.storage.sync.get(FeedLib.PROXY_DEFAULTS).then(p => {
  const on = document.getElementById('proxyOn'), pre = document.getElementById('proxyPrefix'), skip = document.getElementById('proxySkip');
  on.checked = p.proxyOn; pre.value = p.proxyPrefix; skip.value = p.proxySkip;
  on.onchange = () => chrome.storage.sync.set({ proxyOn: on.checked }).then(flash);
  // saved as you type (closing the page without leaving the box used to lose the change)
  let preT = null;
  const savePre = () => { clearTimeout(preT); const v = pre.value.trim(); if (v !== p.proxyPrefix) { p.proxyPrefix = v; chrome.storage.sync.set({ proxyPrefix: v }).then(() => { flash(); proxyStat(); }); } };
  pre.oninput = () => { clearTimeout(preT); preT = setTimeout(savePre, 600); };
  pre.onchange = savePre;
  skip.onchange = () => chrome.storage.sync.set({ proxySkip: skip.value.trim() }).then(flash);
  document.getElementById('proxySkipReset').onclick = () => { skip.value = FeedLib.PROXY_DEFAULTS.proxySkip; chrome.storage.sync.set({ proxySkip: skip.value }).then(flash); };
});

// reader layout
chrome.storage.sync.get({ showVideos: true, figTables: 'together' }).then(s => {
  const v = document.getElementById('showVideos');
  v.checked = s.showVideos;
  v.onchange = () => chrome.storage.sync.set({ showVideos: v.checked }).then(flash);
  document.querySelectorAll('input[name=figTables]').forEach(r => {
    r.checked = r.value === s.figTables;
    r.onchange = () => chrome.storage.sync.set({ figTables: r.value }).then(flash);
  });
});

// Paper Feeds page (kept with the page's other settings in chrome.storage.local "feedOpts")
(async () => {
  const D = FeedLib.FEED_OPTS, LIM = FeedLib.FEED_LIMITS;
  const fields = [...document.querySelectorAll('[data-fo]')];
  const cur = async () => Object.assign({}, D, (await chrome.storage.local.get({ feedOpts: {} })).feedOpts);
  const paint = o => fields.forEach(i => { const k = i.dataset.fo; if (i.type === 'checkbox') i.checked = !!o[k]; else { i.value = o[k]; if (LIM[k]) { i.min = LIM[k][0]; i.max = LIM[k][1]; } } });
  paint(await cur());
  fields.forEach(i => { i.onchange = async () => {
    const o = await cur(), k = i.dataset.fo;
    if (i.type === 'checkbox') o[k] = i.checked;
    else { const v = Math.round(+i.value); if (isNaN(v)) { i.value = o[k]; return; } o[k] = LIM[k] ? Math.max(LIM[k][0], Math.min(LIM[k][1], v)) : v; i.value = o[k]; }
    await chrome.storage.local.set({ feedOpts: o }); flash();
  }; });
  document.getElementById('foDefaults').onclick = async () => {
    const o = await cur(); for (const k in D) if (!['sort', 'unreadOnly'].includes(k)) o[k] = D[k];
    await chrome.storage.local.set({ feedOpts: o }); paint(o); flash();
  };
})();

// library proxy: are you signed in right now?
async function proxyStat() {
  const el = document.getElementById('proxyStat');
  el.textContent = 'Status: checking…';
  const p = await chrome.storage.sync.get(FeedLib.PROXY_DEFAULTS);
  if (!p.proxyOn) { el.textContent = 'Status: the proxy is off.'; return; }
  const st = await FeedLib.proxyStatus(p);
  el.textContent = { in: 'Status: signed in ✓', out: 'Status: signed out. Paper Feeds will ask you to sign in when it needs to.', unknown: 'Status: couldn\'t tell (offline?)' }[st] || '';
}
proxyStat();
