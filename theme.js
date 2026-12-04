// Loaded first in viewer and settings pages so the right theme shows without a flash.
(() => {
  const root = document.documentElement;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = localStorage.getItem('pr-theme') || 'system'; } catch (e) { }
  const apply = () => { root.dataset.theme = choice === 'system' ? (dark.matches ? 'dark' : 'light') : choice; };
  apply();
  dark.addEventListener('change', apply);
  chrome.storage.sync.get({ theme: 'system' }).then(s => {
    choice = s.theme;
    try { localStorage.setItem('pr-theme', choice); } catch (e) { }
    apply();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ch.theme) {
      choice = ch.theme.newValue || 'system';
      try { localStorage.setItem('pr-theme', choice); } catch (e) { }
      apply();
    }
  });
})();
