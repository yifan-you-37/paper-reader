// Runs on every page. If the page looks like a journal article (or a paper on PubMed/PMC/ResearchGate…),
// tell the background, which decides from the settings whether to open the reader.
(() => {
  if (window.top !== window) return;
  const has = n => document.querySelector('meta[name="' + n + '" i], meta[property="' + n + '" i]');
  const article = (has('citation_title') && (has('citation_doi') || has('citation_pdf_url') || has('citation_journal_title') || has('citation_author') || has('dc.identifier')))
    || (has('dc.title') && has('dc.creator') && has('dc.identifier'))          // Science, Sage and other Atypon sites
    || /^https:\/\/ieeexplore\.ieee\.org\/document\/\d+/.test(location.href);
  if (article) chrome.runtime.sendMessage({ type: 'article-page', url: location.href }).catch(() => { });
})();
