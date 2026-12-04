const DEFAULTS = { theme: 'system', autoOpen: false, autoAggregator: true };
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
  const sync = () => { agg.disabled = !auto.checked; agg.closest('label').style.opacity = auto.checked ? 1 : 0.5; };
  sync();
  auto.onchange = () => { sync(); chrome.storage.sync.set({ autoOpen: auto.checked }).then(flash); };
  agg.onchange = () => { chrome.storage.sync.set({ autoAggregator: agg.checked }).then(flash); };
});
