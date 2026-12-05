const DEFAULTS = { theme: 'system', autoOpen: false, autoOpenMode: 'replace', autoAggregator: true, autoZip: false, playAllStart: 5 };
const saved = document.getElementById('saved');
let t;
const flash = () => { saved.textContent = 'Saved'; clearTimeout(t); t = setTimeout(() => { saved.textContent = ''; }, 1500); };
document.getElementById('ver').textContent = chrome.runtime.getManifest().version;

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
  pre.onchange = () => { pre.value = pre.value.trim(); chrome.storage.sync.set({ proxyPrefix: pre.value }).then(flash); };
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
