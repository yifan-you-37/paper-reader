// Manage feeds: which feeds you have, their order, names and visibility; feed addresses and lists;
// Zotero collections; and the WebDAV login for your own PDFs. Everything is saved at once to
// chrome.storage.local, and an open Paper Feeds tab picks it up.
(() => {
  const $ = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const byId = id => document.getElementById(id);
  const L = chrome.storage.local;
  let st = null;                      // FeedLib.loadState() + the feeds' last copies (for titles)
  let feedTitles = {};                // id → title the feed gives itself
  let zcols = {};                     // lib → [collections]

  // ---------- your feeds ----------
  function metaOf(id) {
    for (const src of st.feedUrls) { const f = st.dirs[src] && st.dirs[src].feeds.find(x => x.url === id); if (f) return Object.assign({ from: st.dirs[src].title || src }, f); }
    const p = ((st.zotero || {}).picks || []).find(x => x.id === id);
    if (p) return { title: p.name, description: (p.path || p.name) + (p.sub ? ' · with subcollections' : ''), zotero: true };
    return null;
  }
  const ownTitle = id => (metaOf(id) || {}).title || feedTitles[id] || id.replace(/^https?:\/\//, '').replace(/\.xml$/, '');
  function renderFeeds() {
    const box = byId('feedList'); box.textContent = '';
    const ids = FeedLib.allFeeds(st);
    byId('resetOrder').hidden = !st.feedOrder.length;
    if (!ids.length) { box.append($('div', 'empty', 'No feeds yet. Add feed addresses or Zotero collections below.')); return; }
    for (const id of ids) {
      const m = metaOf(id) || {}, hidden = !!st.hiddenFeeds[id];
      const r = $('div', 'fr' + (hidden ? ' off' : '')); r.dataset.id = id;
      const grip = $('span', 'grip', '⠿'); grip.title = 'Drag to reorder';
      const show = $('input'); show.type = 'checkbox'; show.checked = !hidden; show.title = hidden ? 'Hidden from Paper Feeds' : 'Shown in Paper Feeds';
      show.onchange = () => { if (show.checked) delete st.hiddenFeeds[id]; else st.hiddenFeeds[id] = true; L.set({ hiddenFeeds: st.hiddenFeeds }); renderFeeds(); };
      const main = $('div', 'main');
      const nm = $('input', 'nmIn'); nm.value = st.feedNames[id] || ownTitle(id); nm.placeholder = ownTitle(id); nm.title = 'Rename';
      nm.onchange = () => {
        const v = nm.value.trim();
        if (v && v !== ownTitle(id)) st.feedNames[id] = v; else { delete st.feedNames[id]; nm.value = ownTitle(id); }
        L.set({ feedNames: st.feedNames });
      };
      nm.onkeydown = e => { if (e.key === 'Enter') nm.blur(); };
      main.append(nm);
      const desc = m.description || (m.journals || []).join(', ') || (m.zotero ? '' : id);
      if (desc) main.append($('div', 'desc', desc));
      const tag = m.zotero ? $('span', 'tag z', 'Zotero') : m.from ? $('span', 'tag', 'from ' + m.from) : $('span', 'tag', 'feed');
      r.append(grip, show, main, tag);
      // feeds you added yourself (or Zotero collections) can be removed here; feeds from a list can only be hidden
      if (st.feedUrls.includes(id) || m.zotero) {
        const x = $('a', 'x', '×'); x.title = m.zotero ? 'Remove this collection' : 'Remove this feed';
        x.onclick = () => m.zotero ? togglePick(id, false) : removeSource(id);
        r.append(x);
      } else r.append($('span', 'x', ''));
      dragRow(r, grip, id);
      box.append(r);
    }
  }
  let dragging = null;
  function dragRow(r, grip, id) {
    grip.onmousedown = () => { r.draggable = true; };
    r.ondragstart = e => { dragging = id; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); };
    r.ondragend = () => { r.draggable = false; dragging = null; byId('feedList').querySelectorAll('.dragging,.drop-above,.drop-below').forEach(x => x.classList.remove('dragging', 'drop-above', 'drop-below')); };
    r.ondragover = e => {
      if (!dragging || dragging === id) return;
      e.preventDefault();
      const below = e.offsetY > r.offsetHeight / 2;
      r.classList.toggle('drop-below', below); r.classList.toggle('drop-above', !below);
    };
    r.ondragleave = () => r.classList.remove('drop-above', 'drop-below');
    r.ondrop = e => {
      e.preventDefault();
      if (!dragging || dragging === id) return;
      const order = FeedLib.allFeeds(st).filter(u => u !== dragging);
      order.splice(order.indexOf(id) + (r.classList.contains('drop-below') ? 1 : 0), 0, dragging);
      st.feedOrder = order; L.set({ feedOrder: order }); renderFeeds();
    };
  }
  byId('resetOrder').onclick = () => { st.feedOrder = []; L.set({ feedOrder: [] }); renderFeeds(); };

  // ---------- addresses and lists ----------
  function renderSources() {
    const ul = byId('sources'); ul.textContent = '';
    for (const src of st.feedUrls) {
      const li = $('li'), d = st.dirs[src];
      li.append($('span', 'u', src), $('span', 'k', d ? 'list · ' + d.feeds.length + ' feeds' : 'feed'));
      const x = $('a', 'x', 'remove'); x.onclick = () => removeSource(src);
      li.append(x); ul.append(li);
    }
  }
  async function removeSource(src) {
    st.feedUrls = st.feedUrls.filter(u => u !== src); delete st.dirs[src];
    await L.set({ feedUrls: st.feedUrls }); L.remove('dir:' + src);
    renderSources(); renderFeeds();
  }
  byId('addForm').onsubmit = async e => {
    e.preventDefault();
    const url = byId('addUrl').value.trim(), msg = byId('addMsg');
    if (!/^https?:\/\//.test(url)) return;
    if (st.feedUrls.includes(url)) { msg.textContent = 'Already added.'; return; }
    msg.className = 'small muted'; msg.textContent = 'Checking…';
    try {
      const d = await FeedLib.fetchDir(url);
      if (d) { st.dirs[url] = d; await L.set({ ['dir:' + url]: d }); }
      st.feedUrls.push(url); await L.set({ feedUrls: st.feedUrls });
      msg.className = 'small ok'; msg.textContent = d ? 'Added a list of ' + d.feeds.length + ' feeds.' : 'Added.';
      byId('addUrl').value = '';
      renderSources(); renderFeeds();
    } catch (err) { msg.className = 'small bad'; msg.textContent = 'Could not load it: ' + err.message; }
  };

  // ---------- Zotero ----------
  const zmsg = (t, cls) => { const m = byId('zMsg'); m.className = 'small ' + (cls || 'muted'); m.textContent = t; };
  async function connect(key) {
    zmsg('Connecting…');
    try {
      const who = await FeedLib.checkKey(key);
      if (!who.libs.length) throw new Error('the key can\'t read any library');
      st.zotero = Object.assign({}, st.zotero, { key, userID: who.userID, username: who.username, libs: who.libs, picks: (st.zotero.picks || []) });
      await L.set({ zotero: st.zotero });
      byId('zKey').value = ''; byId('zKey').placeholder = 'Connected as ' + who.username + ' (paste a new key to change it)';
      byId('zForget').hidden = false;
      await loadCollections();
    } catch (e) { zmsg('Could not connect: ' + e.message, 'bad'); }
  }
  async function loadCollections() {
    const z = st.zotero; if (!z.key) return;
    zmsg('Loading collections…');
    try {
      for (const l of z.libs) zcols[l.lib] = await FeedLib.collections(l.lib, z.key);
      zmsg('Connected as ' + z.username + '. Tick the collections to add.', 'ok');
    } catch (e) { zmsg('Could not load collections: ' + e.message, 'bad'); }
    renderTree();
  }
  const pathOf = (cols, c) => { const names = [c.name]; let p = c.parent; while (p) { const q = cols.find(x => x.key === p); if (!q) break; names.unshift(q.name); p = q.parent; } return names.join(' › '); };
  function renderTree() {
    const box = byId('zTree'); box.textContent = '';
    const z = st.zotero; if (!z.key) return;
    for (const l of z.libs || []) {
      const cols = zcols[l.lib] || [];
      if ((z.libs || []).length > 1 || !cols.length) box.append($('div', 'lib', l.name + (cols.length ? '' : ' (no collections)')));
      const build = parent => {
        const ul = $('ul', parent ? '' : 'libtree');
        for (const c of cols.filter(x => x.parent === parent).sort((a, b) => a.name.localeCompare(b.name))) {
          const id = 'zotero:' + l.lib + '/' + c.key, pick = (z.picks || []).find(p => p.id === id);
          const kids = cols.some(x => x.parent === c.key);
          const li = $('li', kids && closedKeys.has(c.key) ? 'closed' : ''), row = $('div', 'c');
          const tw = $('span', 'tw', kids ? (li.classList.contains('closed') ? '▸' : '▾') : '');
          if (kids) tw.onclick = () => { li.classList.toggle('closed'); closedKeys[li.classList.contains('closed') ? 'add' : 'delete'](c.key); tw.textContent = li.classList.contains('closed') ? '▸' : '▾'; };
          const lab = $('label'), cb = $('input'); cb.type = 'checkbox'; cb.checked = !!pick;
          cb.onchange = () => togglePick(id, cb.checked, { lib: l.lib, coll: c.key, name: c.name, path: pathOf(cols, c) });
          lab.append(cb, $('span', '', c.name));
          row.append(tw, lab, $('span', 'n', c.items ? c.items + (c.items === 1 ? ' item' : ' items') : ''));
          if (kids) {
            const sl = $('label', 'subt'), sc = $('input'); sc.type = 'checkbox'; sc.checked = !!(pick && pick.sub); sc.disabled = !pick;
            sc.onchange = () => setSub(id, sc.checked);
            sl.append(sc, $('span', '', 'include subcollections')); row.append(sl);
          }
          li.append(row);
          if (kids) li.append(build(c.key));
          ul.append(li);
        }
        return ul;
      };
      box.append(build(null));
    }
  }
  const closedKeys = new Set();      // collections you folded up (the tree starts fully open)
  async function togglePick(id, on, info) {
    const z = st.zotero; z.picks = (z.picks || []).filter(p => p.id !== id);
    if (on) z.picks.push(Object.assign({ id, sub: false }, info));
    else { delete st.hiddenFeeds[id]; await L.set({ hiddenFeeds: st.hiddenFeeds }); }
    await L.set({ zotero: z });
    renderTree(); renderFeeds();
  }
  async function setSub(id, sub) {
    const p = (st.zotero.picks || []).find(x => x.id === id); if (!p) return;
    p.sub = sub; await L.set({ zotero: st.zotero }); renderFeeds();
  }
  byId('zForm').onsubmit = e => { e.preventDefault(); const k = byId('zKey').value.trim(); if (k) connect(k); else loadCollections(); };
  byId('zForget').onclick = async () => {
    if (!confirm('Disconnect Zotero? Your Zotero collections are removed from Paper Feeds.')) return;
    st.zotero = {}; await L.set({ zotero: {} });
    byId('zKey').placeholder = 'Zotero API key'; byId('zForget').hidden = true; zcols = {};
    zmsg(''); renderTree(); renderFeeds();
  };

  // ---------- WebDAV (your PDFs) ----------
  const dmsg = (t, cls) => { const m = byId('dMsg'); m.className = 'small ' + (cls || 'muted'); m.textContent = t; };
  const paintRegion = () => { byId('dUrlRow').hidden = byId('dRegion').value !== 'custom'; };
  byId('dRegion').onchange = paintRegion;
  byId('dForm').onsubmit = async e => {
    e.preventDefault();
    const c = { region: byId('dRegion').value, url: byId('dUrl').value.trim(), user: byId('dUser').value.trim(),
      pass: byId('dPass').value || (st.webdav || {}).pass || '' };
    st.webdav = c; await L.set({ webdav: c });
    byId('dPass').value = ''; byId('dPass').placeholder = c.pass ? 'saved (type to change)' : '';
    dmsg('Saved. Testing…');
    try { await FeedLib.testWebDav(c); dmsg('Saved, and the Zotero folder is there.', 'ok'); }
    catch (err) { dmsg('Saved, but the test failed: ' + err.message, 'bad'); }
  };
  byId('dForget').onclick = async () => {
    st.webdav = {}; await L.set({ webdav: {} });
    byId('dUser').value = ''; byId('dPass').value = ''; byId('dPass').placeholder = ''; dmsg('Forgotten.');
  };

  // ---------- start ----------
  (async () => {
    st = await FeedLib.loadState();
    const ids = FeedLib.allFeeds(st), fc = await L.get(ids.map(u => 'feed:' + u));
    for (const id of ids) if (fc['feed:' + id]) feedTitles[id] = fc['feed:' + id].title;
    renderFeeds(); renderSources();
    const d = st.webdav || {};
    byId('dRegion').value = d.region || 'us'; byId('dUrl').value = d.url || ''; byId('dUser').value = d.user || '';
    byId('dPass').placeholder = d.pass ? 'saved (type to change)' : ''; paintRegion();
    if (st.zotero.key) {
      byId('zKey').placeholder = 'Connected as ' + st.zotero.username + ' (paste a new key to change it)';
      byId('zForget').hidden = false;
      loadCollections();
    }
    if (location.hash === '#zotero') byId('zKey').focus();
  })();
  // Another tab changed something: keep this page in step
  chrome.storage.onChanged.addListener(async (ch, area) => {
    if (area !== 'local' || !Object.keys(ch).some(k => FeedLib.CONFIG_KEYS.includes(k))) return;
    if (document.activeElement && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) return;   // don't redraw under your cursor
    st = await FeedLib.loadState();
    renderFeeds(); renderSources(); renderTree();
  });
})();
