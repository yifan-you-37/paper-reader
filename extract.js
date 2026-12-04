// Injected into the article tab. Collects everything the viewer needs and returns it.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // IEEE loads its "Supplemental Items" list only when that dropdown/tab is opened.
  let ieeeMediaPage = '';
  if (/ieeexplore\.ieee\.org$/.test(location.hostname) || document.querySelector('a.document-tab-link[href*="ieeexplore.ieee.org/document/"]')) {
    const hasMedia = () => document.querySelector('.media-item a[href*="/ielx"], a[href*=".MM."]');
    const tab = document.querySelector('a.document-tab-link[href$="/media"]');
    if (tab) ieeeMediaPage = tab.href;
    if (!hasMedia()) {
      const acc = document.querySelector('button#media[aria-expanded="false"]');
      if (acc) acc.click(); else if (tab) tab.click();
      for (let i = 0; i < 25 && !hasMedia(); i++) await sleep(200);
    }
  }

  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  const abs = u => { try { return new URL(u, document.baseURI).href; } catch (e) { return ''; } };
  const ext = u => { try { const p = new URL(u); const f = p.searchParams.get('file') || p.pathname; const m = f.match(/\.([a-z0-9]{2,5})$/i); return m ? m[1].toLowerCase() : ''; } catch (e) { return ''; } };
  const fileName = u => { try { const p = new URL(u); return dec(p.searchParams.get('file') || p.pathname.split('/').pop()); } catch (e) { return u; } };

  // ---------- metadata ----------
  const metaMap = {};
  document.querySelectorAll('meta[name],meta[property]').forEach(m => {
    const k = (m.getAttribute('name') || m.getAttribute('property')).toLowerCase();
    const v = clean(m.getAttribute('content'));
    if (v) (metaMap[k] = metaMap[k] || []).push(v);
  });
  const meta = (...keys) => { for (const k of keys) if (metaMap[k]) return metaMap[k][0]; return ''; };
  const metas = (...keys) => { for (const k of keys) if (metaMap[k]) return [...new Set(metaMap[k])]; return []; };

  // IEEE keeps its metadata in a script object
  let ieee = null;
  for (const s of document.querySelectorAll('script:not([src])')) {
    const t = s.textContent;
    const i = t.indexOf('xplGlobal.document.metadata');
    if (i < 0) continue;
    const j = t.indexOf('{', i);
    let depth = 0, k = j, inStr = false, q = '';
    for (; k < t.length; k++) {
      const c = t[k];
      if (inStr) { if (c === '\\') k++; else if (c === q) inStr = false; continue; }
      if (c === '"' || c === "'") { inStr = true; q = c; } else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
    }
    try { ieee = JSON.parse(t.slice(j, k + 1)); } catch (e) { }
    break;
  }

  const title = clean(ieee && (ieee.formulaStrippedArticleTitle || ieee.title)) || meta('citation_title', 'dc.title', 'og:title') || clean((document.querySelector('h1') || {}).textContent) || document.title;
  let authors = ieee && Array.isArray(ieee.authors) ? ieee.authors.map(a => clean(a.name)).filter(Boolean) : [];
  if (!authors.length) authors = metas('citation_author', 'dc.creator', 'article:author').filter(a => !/^https?:/.test(a));
  if (!authors.length) authors = [...new Set([...document.querySelectorAll('[property=author] [property=givenName]')].map(g => clean(g.textContent + ' ' + ((g.parentElement.querySelector('[property=familyName]') || {}).textContent || ''))))];
  const journal = clean(ieee && ieee.displayPublicationTitle) || meta('citation_journal_title', 'citation_conference_title', 'og:site_name');
  const date = clean(ieee && ieee.publicationDate) || meta('citation_publication_date', 'citation_online_date', 'citation_date', 'dc.date', 'article:published_time');
  let doi = clean(ieee && ieee.doi) || meta('citation_doi') || (metas('dc.identifier').find(x => /^(doi:)?10\.\d{4,}\//i.test(x)) || '').replace(/^doi:/i, '');
  if (!doi) { const m = (meta('og:url') + ' ' + ((document.querySelector('link[rel=canonical]') || {}).href || '')).match(/10\.\d{4,}\/[^?#\s]+/); if (m) doi = dec(m[0]); }
  if (!doi) { const m = location.href.match(/10\.\d{4,}\/[^?#]+/); if (m) doi = dec(m[0]); }

  const JUNK = 'button,script,style,noscript,.sr-only,.figure-extra,.links,[class*=download],[class*=pill],[aria-hidden=true]';
  const textOf = el => {
    const c = el.cloneNode(true);
    c.querySelectorAll(JUNK).forEach(x => x.remove());
    c.querySelectorAll('div,p,[role=paragraph],li,br,h1,h2,h3,h4,h5,h6,fig').forEach(x => { x.before(' '); x.after(' '); });
    return clean(c.textContent);
  };

  // ---------- abstract ----------
  let abstract = [];
  if (ieee && ieee.abstract) abstract = [clean(ieee.abstract.replace(/<[^>]+>/g, ' '))];
  const absSel = ['.article-section__abstract .article-section__content', 'section#abstract', '#abstract', '#Abs1-content', 'section[id^=abstract]', '.abstractSection', 'div.abstract', 'section.abstract', '[class*=abstract]', '[id*=abstract]'];
  for (const sel of abstract.length ? [] : absSel) {
    const el = [...document.querySelectorAll(sel)].find(x => { const n = clean(x.textContent).length; return n > 150 && n < 8000; });
    if (!el) continue;
    const paras = [...el.querySelectorAll('p,[role=paragraph]')].filter(p => !p.parentElement.closest('p,[role=paragraph]') || p.parentElement === el).map(textOf).filter(t => t.length > 20);
    abstract = paras.length ? [...new Set(paras)] : [textOf(el).replace(/^abstract\s*/i, '')];
    break;
  }
  if (!abstract.length) { const m = meta('citation_abstract', 'dc.description', 'description', 'og:description'); if (m) abstract = [m]; }

  // ---------- figures ----------
  const IMGX = /\.(jpe?g|png|gif|webp|tiff?)(?=$|[?&#])/i;
  const bestSrcset = el => {
    const ss = el && (el.getAttribute('srcset') || el.getAttribute('data-srcset'));
    if (!ss) return '';
    const parts = ss.split(',').map(s => s.trim().split(/\s+/)).filter(p => p[0]);
    parts.sort((a, b) => (parseFloat(b[1]) || 1) - (parseFloat(a[1]) || 1));
    return parts.length ? parts[0][0] : '';
  };
  const SUPPCTX = '[id*=suppl i],[class*=suppl i],[id*=supporting i],[class*=supporting i]';
  const figures = [], seenImg = new Set();
  document.querySelectorAll('figure, div.figure').forEach(f => {
    if (f.parentElement && f.parentElement.closest('figure, div.figure')) return;
    if (f.closest(SUPPCTX) && !f.closest('main section[id^=sec], .article-section__content')) { /* allow inline */ }
    const img = f.querySelector('img');
    if (!img) return;
    const a = img.closest('a');
    let src = img.getAttribute('data-lg-src') || img.getAttribute('data-large-src') || img.getAttribute('data-hi-res-src') ||
      (a && IMGX.test(a.href) ? a.href : '') ||
      bestSrcset(f.querySelector('source[srcset],source[data-srcset]')) || bestSrcset(img) ||
      img.getAttribute('data-src') || img.getAttribute('src') || '';
    src = abs(src);
    if (!src || src.startsWith('data:')) return;
    src = src.replace(/(media\.springernature\.com)\/(lw|m|w)\d+\//, '$1/full/');
    if (seenImg.has(src)) return;
    seenImg.add(src);
    let parts = [...f.querySelectorAll('figcaption,.figcaption,[class*=description],[data-test=bottom-caption]')];
    parts = parts.filter(p => !parts.some(q => q !== p && q.contains(p)));
    if (!parts.length) { const c = f.querySelector('[class*=caption]'); if (c) parts = [c]; }
    let cap = [...new Set(parts.map(textOf).filter(Boolean))].join(' ');
    if (!cap) cap = clean(img.getAttribute('alt'));
    figures.push({ src, cap });
  });

  // ---------- supplementary: links ----------
  const VIDX = /^(mp4|m4v|mov|webm|avi|mkv|mpg|mpeg|wmv|ogv)$/;
  const DOCX = /^(pdf|docx?|xlsx?|csv|pptx?|txt|zip|rar|7z|tif|tiff)$/;
  const mainPdf = new Set([meta('citation_pdf_url')].filter(Boolean).map(abs));
  const isMainPdf = u => mainPdf.has(u) || /\/doi\/(e?pdf|pdfdirect|reader)\/|\/stamp\/stamp\.jsp|\/articles\/[^/]+\.pdf$|\/content\/pdf\//i.test(u);
  const SUPPURL = /suppl|supplement|esm|MediaObjects|downloadSupplement|sapp\.|\.MM\.|\/ielx\d*\/|multimedia|_sm\.pdf/i;
  const SIZE = /\(?\b(\d+(?:\.\d+)?)\s*(KB|MB|GB)\b\)?/i;
  const GENERIC = /^(download|pdf|docx?|zip|xlsx?|file|here|link|view|open)\b|^\s*$|\.[a-z0-9]{2,4}$/i;
  const labelFor = (a, fallback) => {
    let t = textOf(a).replace(/\(\s*download[^)]*\)/ig, '').replace(SIZE, '').replace(/^download,?\s*/i, '').trim();
    if (t.length > 3 && !GENERIC.test(t)) return t.slice(0, 160);
    const box = a.closest('li,tr,[class*=item],[class*=supplementary-material],[class*=suppl]');
    if (box) {
      const h = box.querySelector('h3,h4,h5,[class*=title],[class*=description],b,strong');
      const ht = h ? textOf(h) : '';
      if (ht && ht.length > 2 && !GENERIC.test(ht)) return ht.slice(0, 160);
    }
    return fallback;
  };
  const sizeFor = a => {
    const m = (textOf(a) + ' ' + textOf(a.closest('li,tr,td,[class*=item]') || a)).match(SIZE);
    return m ? m[1] + ' ' + m[2].toUpperCase() : '';
  };

  const videos = [], docs = [], seenUrl = new Set();
  document.querySelectorAll('a[href]').forEach(a => {
    const u = a.href;
    if (!/^https?:/.test(u)) return;
    const key = u.split('#')[0];
    if (seenUrl.has(key)) return;
    const e = ext(u);
    if (VIDX.test(e)) {
      seenUrl.add(key);
      videos.push({ url: u, name: fileName(u), label: labelFor(a, ''), size: sizeFor(a) });
    } else if (DOCX.test(e) && !isMainPdf(u) && (SUPPURL.test(u) || a.closest(SUPPCTX))) {
      seenUrl.add(key);
      docs.push({ url: u, name: fileName(u), label: labelFor(a, fileName(u)), kind: e, size: sizeFor(a) });
    }
  });
  document.querySelectorAll('video[src],video source[src]').forEach(v => {
    const s = abs(v.getAttribute('src'));
    if (!s || !/^https?:/.test(s) || seenUrl.has(s)) return;
    seenUrl.add(s);
    videos.push({ url: s, name: fileName(s), label: '', size: '' });
  });

  // ---------- streaming players (Sage / Brightcove) ----------
  const embeds = [], bcByBox = new Map();
  document.querySelectorAll('[data-account][data-video-id]').forEach(el => {
    const box = el.closest('.core-supplementary-material') || el.closest('figure') || el;
    const cur = bcByBox.get(box);
    const vid = el.getAttribute('data-video-id');
    if (cur && /^\d+$/.test(cur.videoId)) return;
    const d = box.querySelector('.core-description,figcaption');
    bcByBox.set(box, { type: 'brightcove', account: el.getAttribute('data-account'), player: el.getAttribute('data-player') || 'default', videoId: vid, label: d ? textOf(d) : 'Video' });
  });
  let bc = [...bcByBox.values()];
  if (bc.some(e => e.label !== 'Video')) bc = bc.filter(e => e.label !== 'Video');
  if (bc.some(e => /^\d+$/.test(e.videoId))) bc = bc.filter(e => /^\d+$/.test(e.videoId));
  const seenVid = new Set();
  bc = bc.filter(e => !seenVid.has(e.videoId) && seenVid.add(e.videoId));
  embeds.push(...bc);
  // other hosted players inside figures (e.g. Science's in-article movies)
  document.querySelectorAll('figure iframe[src]').forEach(fr => {
    const src = abs(fr.getAttribute('src'));
    if (!/^https?:/.test(src)) return;
    const f = fr.closest('figure'), c = f.querySelector('figcaption');
    embeds.push({ type: 'iframe', src, label: c ? textOf(c) : 'Video', anchor: f.id || '' });
  });

  if (ieeeMediaPage && !docs.length && !videos.length) docs.push({ url: ieeeMediaPage, name: 'Supplemental Items', label: 'Supplemental Items (open on IEEE Xplore)', kind: 'page', size: '' });
  return {
    url: location.href, title, authors, journal, date, doi, abstract, figures, videos,
    embeds, docs, extracted: new Date().toISOString()
  };
})();
