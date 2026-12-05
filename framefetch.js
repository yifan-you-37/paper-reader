// Feeds page: an invisible frame reading a publisher page (window.name "pr-load-…") reports in, so the
// feeds page learns which frame it is and when it has loaded.
(() => {
  if (window.top === window || !/^pr-load-/.test(window.name)) return;
  const say = () => { try { chrome.runtime.sendMessage({ type: 'pr-frame', name: window.name, url: location.href, title: document.title, rs: document.readyState }).catch(() => { }); } catch (e) { } };
  say();
  document.addEventListener('readystatechange', say);
})();

// Runs only inside the hidden publisher frame that the reader tab creates (window.name "pr-helper-…").
// Downloads requested by the reader are made from here, i.e. from the publisher's own page, which sites
// with bot checks (science.org, sagepub.com) accept, and streamed back to the reader in chunks.
(() => {
  if (window.top === window || !/^pr-helper-/.test(window.name)) return;
  const anc = location.ancestorOrigins;
  if (!anc || !anc.length || anc[anc.length - 1] !== 'chrome-extension://' + chrome.runtime.id) return;
  const port = chrome.runtime.connect({ name: 'pr-frame-' + window.name.slice(10) });
  port.onMessage.addListener(async ({ id, url }) => {
    try {
      const r = await fetch(url, { credentials: 'include' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const type = r.headers.get('content-type') || '';
      if (/text\/html/i.test(type)) throw new Error('the site sent a web page instead of the file');
      const total = +r.headers.get('content-length') || 0, rd = r.body.getReader();
      let got = 0, buf = [], bl = 0;
      const flush = () => {
        if (!bl) return;
        const all = new Uint8Array(bl); let o = 0;
        for (const b of buf) { all.set(b, o); o += b.length; }
        let s = '';
        for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
        port.postMessage({ id, chunk: btoa(s), got, total });
        buf = []; bl = 0;
      };
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        buf.push(value); bl += value.length; got += value.length;
        if (bl >= 2097152) flush();
      }
      flush();
      port.postMessage({ id, done: true, type });
    } catch (e) { port.postMessage({ id, err: e.message }); }
  });
})();
