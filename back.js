// First entry in a reader tab's history. Opening the reader passes through it; pressing Back lands on it,
// and it then returns you to the publisher's page: the original tab if it is still open, otherwise this tab.
(() => {
  const q = new URLSearchParams(location.search);
  const to = q.get('to'), articleTab = +q.get('tab') || 0;
  const goBack = async () => {
    const me = await chrome.tabs.getCurrent();
    if (articleTab) {
      try {
        const t = await chrome.tabs.get(articleTab);
        if (t && new URL(t.url).origin === new URL(to).origin) {
          await chrome.tabs.update(t.id, { active: true });
          await chrome.tabs.remove(me.id);
          return;
        }
      } catch (e) { }
    }
    try { const u = new URL(to); u.hash = ''; await chrome.storage.session.set({ ['shown:' + me.id + ':' + u.href]: 1 }); } catch (e) { }   // don't bounce back into the reader
    location.replace(to);
  };
  addEventListener('pageshow', () => {
    if (sessionStorage.getItem('pr-back-seen')) goBack();          // we got here by pressing Back
    else sessionStorage.setItem('pr-back-seen', '1');               // first visit: the reader is about to load
  });
})();
