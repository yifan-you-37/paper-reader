// Runs on every page. Reports (1) whether the page looks like a journal article, for auto-open, and
// (2) how many figures / videos / supplementary files it has, so the toolbar icon can show whether the
// reader is worth opening. Nothing leaves the browser; it only messages Paper Reader's own background.
(() => {
  if (window.top !== window) return;
  const has = n => document.querySelector('meta[name="' + n + '" i], meta[property="' + n + '" i]');
  const isArticle = () => !!((has('citation_title') && (has('citation_doi') || has('citation_pdf_url') || has('citation_journal_title') || has('citation_author') || has('dc.identifier')))
    || (has('dc.title') && has('dc.creator') && has('dc.identifier'))          // Science, Sage and other Atypon sites
    || /^https:\/\/ieeexplore\.ieee\.org\/document\/\d+/.test(location.href));

  const FIG = 'figure img, div.figure img, div.figureView img, div.html-fig-wrap img, div.fig.fig-section img, div.figure-table-wrapper .figure-label ~ * img';
  // tables: the publishers' table boxes (same list as the reader), or any table with a "Table n" caption
  const TBOX = '.table-wrap, .NLM_table-wrap, div.tables, .article-table-content, figure.table, .c-article-table, .html-table_wrap, .table-container, .tableContainer, div.boxout, .figure-table-wrapper';
  const countTables = () => {
    const caps = [...document.querySelectorAll(TBOX)].filter(b => !(b.parentElement && b.parentElement.closest(TBOX)) && !b.closest('.tpr, [class*=tpr__], nav, footer'))
      .map(b => ((b.querySelector('caption, .caption, [class*=caption], .table-label, .label, [class*=label], header, b') || {}).textContent || '').replace(/\s+/g, ' ').trim())
      .filter(t => /^(table|box)\s*[A-Z]?\d/i.test(t));
    const capd = [...document.querySelectorAll('table > caption')].filter(c => /^\s*table\s*\d/i.test(c.textContent) && !c.closest(TBOX)).length;
    return new Set(caps.map(t => t.slice(0, 60).toLowerCase())).size + capd;      // pages that show a table twice count it once
  };
  const MEDIA = /\.(mp4|m4v|mov|webm|avi|zip)(\?|#|$)|downloadSupplement|\/suppl_file\/|\/suppl\/|MediaObjects\/.*_ESM|\/article\/10\.\d+\/[^/]+\/s\d+$|doi\.org\/10\.\d+\/.+\/data\d+$|\.MM\./i;
  const count = () => ({
    article: isArticle(),
    figures: new Set([...document.querySelectorAll(FIG)].map(i => i.getAttribute('src') || i.getAttribute('data-src') || Math.random())).size,
    tables: countTables(),
    media: [...document.querySelectorAll('a[href]')].filter(a => MEDIA.test(a.getAttribute('href'))).length
      + document.querySelectorAll('[data-account][data-video-id], figure iframe[src*="cadmore"], video[src]').length
  });
  let last = '';
  const send = () => {
    const st = count(), k = JSON.stringify(st);
    if (k === last) return;
    last = k;
    chrome.runtime.sendMessage(Object.assign({ type: 'page-status', url: location.href }, st)).catch(() => { });
    // auto-open decision: the background only opens the reader when there is something to show
    if (st.article) chrome.runtime.sendMessage(Object.assign({ type: 'article-page', url: location.href }, st)).catch(() => { });
  };
  send();
  // pages such as IEEE add their full text after loading: keep the count current for a while
  let t;
  const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(send, 1200); });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => { mo.disconnect(); send(); }, 20000);
})();
