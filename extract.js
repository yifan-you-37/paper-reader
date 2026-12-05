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

  // Cloudflare hides emails as hex; decode them so corresponding-author emails can be read
  const cfDecode = hex => { try { const k = parseInt(hex.slice(0, 2), 16); let o = ''; for (let i = 2; i < hex.length; i += 2) o += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return o; } catch (e) { return ''; } };
  document.querySelectorAll('.__cf_email__[data-cfemail]').forEach(e => { const m = cfDecode(e.getAttribute('data-cfemail')); if (m) e.textContent = m; });
  document.querySelectorAll('a[href*="/cdn-cgi/l/email-protection#"]').forEach(a => { const m = cfDecode(a.getAttribute('href').split('#')[1] || ''); if (m && /@/.test(m)) a.setAttribute('href', 'mailto:' + m); });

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
  if (!authors.length) authors = metas('citation_author', 'dc.creator', 'article:author').filter(a => !/^https?:/.test(a)).map(a => a.replace(/^([^,]+),\s*([^,]+)$/, '$2 $1'));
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

  // ---------- authors in detail: affiliations, corresponding / equal-contribution marks ----------
  const affs = [];
  const affIdx = a => { a = clean(a).replace(/\s+([,;.])/g, '$1').replace(/[.;,]\s*$/, ''); if (!a || !/[a-z]{3}/i.test(a)) return -1; let i = affs.indexOf(a); if (i < 0) { affs.push(a); i = affs.length - 1; } return i; };
  const flipName = n => { const m = n.match(/^([^,]+),\s*(.+)$/); return m ? m[2] + ' ' + m[1] : n; };
  const key = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  let people = [], notes = [];
  const person = (name, extra) => Object.assign({ name: clean(name), aff: [], marks: [], corr: false, equal: false, email: '', orcid: '' }, extra || {});

  if (ieee && Array.isArray(ieee.authors) && ieee.authors.length) {                  // IEEE
    people = ieee.authors.map(a => person(a.name, { aff: (a.affiliation || []).map(affIdx).filter(i => i >= 0), orcid: a.id && /orcid/.test(a.id) ? a.id : '' }));
  }
  if (!people.length) {                                                               // PNAS, Science, Sage (Atypon)
    const seen = new Set();
    document.querySelectorAll('.core-authors [property=author]').forEach(el => {
      const g = el.querySelector('[property=givenName]'), f = el.querySelector('[property=familyName]');
      const name = clean(((g || {}).textContent || '') + ' ' + ((f || {}).textContent || '')) || clean((el.querySelector('[property=name]') || {}).textContent);
      if (!name || seen.has(name)) return;
      seen.add(name);
      const head = el.querySelector('.heading') || el;
      const marks = [...head.querySelectorAll('sup')].map(x => clean(x.textContent)).join(',').split(/[,\s]+/).filter(Boolean);
      const aff = [...el.querySelectorAll('[property=affiliation]')].map(a => affIdx(textOf(a.querySelector('[property=name]') || a))).filter(i => i >= 0);
      const o = el.querySelector('a[href*="orcid.org"]');
      people.push(person(name, { marks, aff: [...new Set(aff)], orcid: o ? o.href : '' }));
    });
    const nb = document.querySelector('.core-authors-notes');
    if (nb) {
      let blocks = [...nb.querySelectorAll('[role=doc-footnote]')];
      if (!blocks.length) blocks = [...nb.querySelectorAll('[role=paragraph], p')].filter(b => !b.parentElement.closest('[role=paragraph], p'));
      blocks.forEach(b => {
        const lab = b.querySelector('.label');
        let label = lab ? clean(lab.textContent) : '';
        let text = textOf(b);
        if (label && text.startsWith(label)) text = text.slice(label.length).trim();
        if (!label) { const m = text.match(/^([*†‡§¶#]+|\d{1,2}(?=\s))\s*/); if (m) { label = m[1]; text = text.slice(m[0].length); } }
        if (text && !/^i?ORCID ID/i.test(text)) notes.push({ label, text });
      });
    }
  }
  if (!people.length && document.querySelector('[data-testid=article-author], .art-authors')) {   // MDPI
    const labelled = {};                                   // label -> affiliation index or note
    const affEls = document.querySelectorAll('[data-testid=article-affiliation]').length ? document.querySelectorAll('[data-testid=article-affiliation]') : document.querySelectorAll('.art-affiliations .affiliation');
    affEls.forEach(el => {
      const lab = clean((el.querySelector('sup, .affiliation-item') || {}).textContent);
      const txt = textOf(el.querySelector('.m-rich-text, .affiliation-name') || el).replace(new RegExp('^' + lab.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*'), '');
      if (/^\d+$/.test(lab)) labelled[lab] = affIdx(txt);
      else if (lab) notes.push({ label: lab, text: txt });
    });
    const authEls = document.querySelectorAll('[data-testid=article-author]').length ? document.querySelectorAll('[data-testid=article-author]') : document.querySelectorAll('.art-authors .inlineblock');
    const seen = new Set();
    authEls.forEach(el => {
      const n = el.querySelector('[itemprop=name], .profile-card-drop, a');
      const name = clean(n ? n.textContent : el.textContent).replace(/[,*†‡§\d\s]+$/, '');
      if (!name || seen.has(name)) return;
      seen.add(name);
      const marks = clean([...el.querySelectorAll('sup')].map(x => x.textContent).join(',')).split(/[,\s]+/).filter(Boolean);
      const o = el.querySelector('a[href*="orcid.org"]');
      const em = el.querySelector('a[href^="mailto:"]');
      people.push(person(name, { marks: marks.filter(m => !/^\d+$/.test(m)), aff: marks.filter(m => /^\d+$/.test(m) && labelled[m] >= 0).map(m => labelled[m]), orcid: o ? o.href : '', email: em ? em.getAttribute('href').slice(7) : '' }));
    });
  }
  if (!people.length && document.querySelector('.al-author-name .linked-name')) {      // Silverchair (ASME, Oxford Academic)
    const seen = new Set();
    document.querySelectorAll('.al-author-name').forEach(el => {
      const n = el.querySelector('.linked-name'), name = n ? clean(n.textContent) : '';
      if (!name || seen.has(name)) return;
      seen.add(name);
      const card = el.querySelector('.info-card-author, .al-author-info-wrap') || el;
      const aff = [...card.querySelectorAll('.info-card-affilitation .aff, .info-card-affiliation .aff, .aff')].map(a => affIdx(textOf(a))).filter(i => i >= 0);
      const em = card.querySelector('a[href^="mailto:"]'), o = card.querySelector('a[href*="orcid.org"]');
      const corr = !!el.querySelector('[class*=orrespond], [title*=orrespond i], [aria-label*=orrespond i]') || /correspond/i.test(clean((card.querySelector('.info-card-footnote, .info-card-note') || {}).textContent));
      people.push(person(name, { aff: [...new Set(aff)], corr, email: em ? em.getAttribute('href').slice(7) : '', orcid: o ? o.href : '' }));
    });
  }
  if (!people.length && document.querySelector('.author-group [data-xocs-content-type=author]')) {   // ScienceDirect (Elsevier)
    const affBy = {};                                       // label -> affiliation, from the page's own data
    for (const sc of document.querySelectorAll('script:not([src])')) {
      const t = sc.textContent; if (t.indexOf('"#name":"affiliation"') < 0) continue;
      for (const m of t.matchAll(/"#name":"affiliation","\$":\{[^}]*\},"\$\$":\[(?:\{"#name":"label","_":"([^"]+)"\},)?\{"#name":"textfn"(?:,"\$":\{[^}]*\})?,"_":"((?:[^"\\]|\\.)*)"/g)) {
        let txt = m[2]; try { txt = JSON.parse('"' + txt + '"'); } catch (e) { }
        affBy[m[1] || ''] = affIdx(txt);
      }
      break;
    }
    const seen = new Set();
    document.querySelectorAll('.author-group [data-xocs-content-type=author]').forEach(b => {
      const name = clean(((b.querySelector('.given-name') || {}).textContent || '') + ' ' + ((b.querySelector('.surname') || {}).textContent || '')) || clean(b.textContent);
      if (!name || seen.has(name)) return;
      seen.add(name);
      const marks = [...b.querySelectorAll('.author-ref sup, .author-ref')].map(x => clean(x.textContent)).join(',').split(/[,\s]+/).filter(Boolean);
      let aff = marks.filter(m => affBy[m] >= 0).map(m => affBy[m]);
      if (!aff.length && affBy[''] >= 0) aff = [affBy['']];
      const corr = !!b.querySelector('svg[title^="Correspond" i], [class*=orrespond]');
      people.push(person(name, { aff: [...new Set(aff)], corr, marks: marks.filter(m => !(affBy[m] >= 0)) }));
    });
  }
  if (!people.length && document.querySelector('.publicationContentAuthors a.entryAuthor')) {   // AJPH and other older Atypon sites
    const seen = new Set();
    document.querySelectorAll('.publicationContentAuthors a.entryAuthor').forEach(a => {
      const name = clean(a.textContent);
      if (!name || seen.has(name)) return;
      seen.add(name); people.push(person(name));
    });
    // "A, B and C are with the …. D is with the …."
    const box = document.querySelector('#author-affiliation span, #author-affiliation');
    const txt = box ? clean(box.textContent).replace(/^Author affiliations, information, and correspondence details\s*/i, '') : '';
    if (txt) {
      const parts = txt.split(/\s+(?:is|are) (?:all )?with (?:the )?/);
      for (let i = 0; i < parts.length - 1; i++) {
        let names = parts[i];
        if (i > 0) {                                            // this part is "<affiliation>. <next names>"
          const cut = Math.min(...people.map(p => names.indexOf('. ' + p.name)).filter(x => x >= 0));
          names = isFinite(cut) ? names.slice(cut + 2) : '';
        }
        let aff = parts[i + 1];
        if (i + 1 < parts.length - 1) { const cut = Math.min(...people.map(p => aff.indexOf('. ' + p.name)).filter(x => x >= 0)); if (isFinite(cut)) aff = aff.slice(0, cut); }
        const ai = affIdx(aff);
        people.forEach(p => { if (ai >= 0 && names.includes(p.name) && !p.aff.includes(ai)) p.aff.push(ai); });
      }
    }
    const cor = document.querySelector('contributor-notes corresp, corresp');
    if (cor) {
      const t = clean(cor.textContent), em = cor.querySelector('a[href^="mailto:"]');
      const who = people.find(p => { const last = p.name.split(' ').pop(); return new RegExp('sent to [^,]*\\b' + last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t); });
      if (who) { who.corr = true; if (em) who.email = em.getAttribute('href').slice(7); }
    }
  }
  if (!people.length && document.querySelector('dt.author-list__name')) {             // IOPscience
    const seen = new Set();
    document.querySelectorAll('dt.author-list__name').forEach(dt => {
      const name = clean(dt.textContent);
      const dd = dt.nextElementSibling;
      if (!name || seen.has(name) || !dd) return;
      seen.add(name);
      const aff = [];
      let inAff = false;
      [...dd.children].forEach(ch => {
        if (ch.classList.contains('author-list__heading')) { inAff = /affiliation/i.test(ch.textContent); return; }
        if (inAff) ch.querySelectorAll('p').forEach(p => { const i = affIdx(textOf(p)); if (i >= 0) aff.push(i); });
      });
      const em = dd.querySelector('a[href^="mailto:"]'), o = dd.querySelector('a[href*="orcid.org"]');
      const t = clean(dd.textContent);
      people.push(person(name, { aff, email: em ? em.getAttribute('href').slice(7) : '', corr: /correspondence/i.test(t), equal: /contributed equally|equal contribution/i.test(t), orcid: o ? o.href : '' }));
    });
  }
  if (!people.length) {                                                               // Taylor & Francis
    const seen = new Set();
    document.querySelectorAll('.entryAuthor').forEach(b => {
      const a = b.querySelector('a.author');
      const name = a ? clean(a.textContent) : '';
      if (!name || seen.has(name)) return;
      seen.add(name);
      const ov = b.querySelector('.overlay');
      let aff = [];
      if (ov) {
        const c = ov.cloneNode(true);
        c.querySelectorAll('.corr-sec, a, img, .heading').forEach(x => x.remove());
        aff = [affIdx(c.textContent)].filter(i => i >= 0);
      }
      const em = b.querySelector('.corr-email a[href^="mailto:"]');
      const o = b.querySelector('a[href*="orcid.org"]');
      people.push(person(name, { aff, corr: !!b.closest('.corresponding') || !!em, email: em ? em.getAttribute('href').slice(7) : '', orcid: o ? o.href : '' }));
    });
  }
  if (!people.length) {                                                               // Wiley
    const boxes = document.querySelectorAll('.desktop-authors .author-info').length ? document.querySelectorAll('.desktop-authors .author-info') : document.querySelectorAll('.author-info');
    const seen = new Set();
    boxes.forEach(b => {
      const n = b.querySelector('.author-name');
      const name = n ? clean(n.textContent) : '';
      if (!name || seen.has(name)) return;
      seen.add(name);
      const aff = [...b.querySelectorAll('p')].filter(x => !x.matches('.author-name, .author-type') && !/^(Contribution|Search for more|Correspondence|Present address)/i.test(clean(x.textContent))).map(x => affIdx(textOf(x))).filter(i => i >= 0);
      const o = b.querySelector('a[href*="orcid.org"]');
      const em = b.querySelector('a[href^="mailto:"]');
      people.push(person(name, { aff, corr: /correspond/i.test(clean((b.querySelector('.author-type') || {}).textContent)), email: em ? em.getAttribute('href').slice(7) : '', orcid: o ? o.href : '' }));
    });
  }
  if (!people.length) {                                                               // generic citation_* tags (Nature and many others)
    document.querySelectorAll('meta[name]').forEach(m => {
      const n = m.getAttribute('name').toLowerCase(), v = clean(m.getAttribute('content'));
      if (!v) return;
      if (n === 'citation_author') people.push(person(flipName(v)));
      else if (!people.length) return;
      else if (n === 'citation_author_institution' || n === 'citation_author_affiliation') { const i = affIdx(v); if (i >= 0 && !people[people.length - 1].aff.includes(i)) people[people.length - 1].aff.push(i); }
      else if (n === 'citation_author_email') { people[people.length - 1].email = v; people[people.length - 1].corr = true; }
      else if (n === 'citation_author_orcid') people[people.length - 1].orcid = /^http/.test(v) ? v : 'https://orcid.org/' + v;
    });
  }
  // what the marks and notes mean
  const byName = n => people.filter(p => { const k = key(p.name); return k && key(n).includes(k); });
  notes.forEach(nt => {
    const hit = nt.label ? people.filter(p => p.marks.includes(nt.label)) : [];
    const email = (nt.text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [])[0] || '';
    if (/correspond|to whom/i.test(nt.text)) hit.forEach(p => { p.corr = true; if (email && !p.email) p.email = email; });
    if (/contributed equally|equal contribution|equally to this work|co-first/i.test(nt.text)) (hit.length ? hit : byName(nt.text)).forEach(p => { p.equal = true; });
    if (!nt.label && email) { const who = people.find(p => key(nt.text).startsWith(key(p.name))); if (who) { who.corr = true; who.email = who.email || email; } }
  });
  document.querySelectorAll('#corresponding-author-list, [id*=corresponding-author i], [class*=corresponding-author i]').forEach(el => {
    const t = clean(el.textContent);
    if (t.length < 600) people.forEach(p => { if (key(t).includes(key(p.name))) p.corr = true; });
  });
  document.querySelectorAll('[id*=author i] p, [class*=author i] p, [id*=equal i], [class*=equal-contrib i]').forEach(el => {
    const t = clean(el.textContent);
    if (t.length < 600 && /contributed equally|equal contribution/i.test(t) && !notes.some(n => t.includes(n.text))) people.forEach(p => { if (key(t).includes(key(p.name))) p.equal = true; });
  });
  if (people.length && !authors.length) authors = people.map(p => p.name);

  // ---------- abstract ----------
  let abstract = [];
  if (ieee && ieee.abstract) abstract = [clean(ieee.abstract.replace(/<[^>]+>/g, ' '))];
  const absSel = ['#AbstractSection', '.article-section__abstract .article-section__content', 'section#abstract', '#abstract', '#Abs1-content', 'section[id^=abstract]', '.abstractSection', 'div.abstract', 'section.abstract', '[class*=abstract]', '[id*=abstract]'];
  for (const sel of abstract.length ? [] : absSel) {
    const el = [...document.querySelectorAll(sel)].find(x => { const n = clean(x.textContent).length; return n > 150 && n < 8000; });
    if (!el) continue;
    const paras = [...el.querySelectorAll('p,[role=paragraph]')].filter(p => !p.parentElement.closest('p,[role=paragraph]') || p.parentElement === el).map(textOf).filter(t => t.length > 20);
    abstract = paras.length ? [...new Set(paras)].filter(t => !/^export citation|^bibtex|^download (pdf|citation)/i.test(t)) : [textOf(el).replace(/^abstract\s*/i, '')];
    break;
  }
  if (!abstract.length) {
    const m = meta('citation_abstract', 'dc.description', 'description', 'og:description');
    if (m) abstract = /<[a-z][^>]*>/i.test(m) ? [...new DOMParser().parseFromString(m, 'text/html').body.querySelectorAll('p')].map(textOf).filter(Boolean) : [m];
    if (!abstract.length && m) abstract = [clean(m.replace(/<[^>]+>/g, ' '))];
  }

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
  const figures = [], seenImg = new Set(), figEls = [];
  // full-size Silverchair image: the signed URL inside its "Download slide"/image link
  const silverFull = f => {
    const a = f.querySelector('a[href*="DownloadImage.aspx?image="]');
    if (!a) return '';
    const h = a.getAttribute('href'), i = h.indexOf('image=') + 6, j = h.indexOf('&sec=', i);
    const u = dec(h.slice(i, j > 0 ? j : undefined));
    return /^https?:\/\//.test(u) ? u : '';
  };
  const FIGSEL = 'figure, div.figure, div.figureView, div.html-fig-wrap, div.fig.fig-section, div.figure-table-wrapper';
  document.querySelectorAll(FIGSEL).forEach(f => {
    if (f.parentElement && f.parentElement.closest(FIGSEL)) return;
    if (f.matches('.fig-modal') || f.closest('.fig-modal, .reveal-modal')) return;
    if (f.closest('.c-reading-companion')) return;                              // Springer Nature's side panel repeats the figures
    if (f.matches('.figure-table-wrapper') && !f.querySelector('.figure-label')) return;   // JAMA: a table, not a figure
    if (f.closest(SUPPCTX) && !f.closest('main section[id^=sec], .article-section__content')) { /* allow inline */ }
    const img = f.querySelector('img');
    if (!img) return;
    const a = img.closest('a');
    let src = silverFull(f) || img.getAttribute('data-lg-src') || img.getAttribute('data-large-src') || img.getAttribute('data-large') || img.getAttribute('data-hi-res-src') ||
      ((f.querySelector('a.fig-dwnld-hi-img[href], a[href*="_hr."], a.download-link[href*="_lrg."]') || {}).href || '') ||
      (a && IMGX.test(a.href) ? a.href : '') ||
      bestSrcset(f.querySelector('source[srcset],source[data-srcset]')) || bestSrcset(img) ||
      img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '';
    src = abs(src);
    if (!src || src.startsWith('data:')) return;
    src = src.replace(/(media\.springernature\.com)\/(lw|m|w)\d+\//, '$1/full/');
    const imgKey = src.replace(/^[a-z]+:\/\//, '');
    if (seenImg.has(imgKey)) return;
    seenImg.add(imgKey);
    let parts = [...f.querySelectorAll('figcaption,.figcaption,.short-legend,.html-fig_description,[class*=description],[data-test=bottom-caption]')];
    parts = parts.filter(p => !parts.some(q => q !== p && q.contains(p)));
    if (!parts.length) { const c = f.querySelector('[class*=caption]'); if (c) parts = [c]; }
    let cap = [...new Set(parts.map(textOf).filter(Boolean))].join(' ');
    const flab = f.querySelector(':scope > .fig-label, :scope > .figure-label');   // Silverchair / JAMA keep "Figure n" apart from the caption
    if (flab && cap && !/^fig/i.test(cap)) { const l = textOf(flab); cap = l + (/[.:]$/.test(l) ? ' ' : '. ') + cap; }
    else if (flab && !cap) cap = textOf(flab);
    if (!cap) cap = clean(img.getAttribute('alt'));
    if (!cap && f.closest('[class*=bstract], [id*=bstract]')) cap = 'Graphical abstract';
    figures.push({ src, cap }); figEls.push(f);
  });

  // ---------- tables ----------
  // { label, cap, html (cleaned <table>s), notes: [..], img (a table published as a picture), remote (a page holding the table) }
  const TBOX = '.table-wrap, .NLM_table-wrap, div.tables, .article-table-content, figure.table, .figure-table-wrapper, div.boxout, .c-article-table, .html-table_wrap, .table-container, .tableContainer, .table-view, div.table[id], section.table[id]';
  const isHiddenCopy = el => !!el.closest('.table-modal, .reveal-modal, [aria-hidden=true], .fig-modal');
  const TABLE_KEEP = { TABLE: 1, THEAD: 1, TBODY: 1, TFOOT: 1, TR: 1, TH: 1, TD: 1, CAPTION: 1, COLGROUP: 1, COL: 1, SUP: 1, SUB: 1, I: 1, EM: 1, B: 1, STRONG: 1, BR: 1, SPAN: 1, P: 1, DIV: 1, UL: 1, OL: 1, LI: 1, IMG: 1, A: 1, U: 1, SMALL: 1, HR: 1 };
  const cleanTable = t => {
    const c = t.cloneNode(true);
    c.querySelectorAll('script, style, button, .sr-only, .screen-reader-only, .MathJax_Preview, .MathJax, .MJX_Assistive_MathML, mjx-assistive-mml').forEach(x => x.remove());
    const walk = el => {
      for (const ch of [...el.children]) {
        if (!TABLE_KEEP[ch.tagName]) { ch.replaceWith(...ch.childNodes); continue; }       // unknown tags: keep their text
        walk(ch);
      }
      if (el === c || TABLE_KEEP[el.tagName]) {
        const keep = {};
        if (el.tagName === 'TD' || el.tagName === 'TH') { for (const a of ['colspan', 'rowspan']) if (el.getAttribute(a)) keep[a] = el.getAttribute(a); const al = el.getAttribute('align') || el.getAttribute('data-xml-align') || ((el.className || '').toString().match(/align[-_](left|right|center)/) || [])[1]; if (al) keep.align = al; }
        if (el.tagName === 'IMG') { const u = el.getAttribute('data-src') || el.getAttribute('src') || ''; if (/^data:/.test(u) && !el.getAttribute('data-src')) { el.remove(); return; } keep.src = abs(u); keep.alt = el.getAttribute('alt') || ''; }
        if (el.tagName === 'A') { const h = el.getAttribute('href') || ''; if (/^(https?:|\/\/)/.test(h) && !/#/.test(h.replace(/^[^#]*/, '')) ) keep.href = abs(h); }
        for (const a of [...el.attributes]) el.removeAttribute(a.name);
        for (const k in keep) el.setAttribute(k, keep[k]);
      }
    };
    walk(c);
    return c.outerHTML;
  };
  const tables = [], seenTab = new Set(), tabEls = [];
  // one footnote per line: list items, paragraphs or footnote blocks if there are several, else the whole text
  const noteLines = el => {
    for (const sel of ['li', '[role=doc-footnote], .fn, .footnote, [class*=footnote__], [id^=tblfn], [id^=tfn]', '[role=paragraph], p', ':scope > div']) {
      const xs = [...el.querySelectorAll(sel)].filter(x => !x.parentElement.closest(sel) || x.parentElement === el);
      if (xs.length > 1) {
        const out = xs.map(textOf).filter(Boolean);
        const lab = el.querySelector('[role=doc-footnote] > .label');        // one labelled footnote in several paragraphs
        if (lab && out.length && !out[0].startsWith(clean(lab.textContent))) out[0] = clean(lab.textContent) + ' ' + out[0];
        return out;
      }
    }
    const parts = el.innerHTML.split(/<br\s*\/?>/i);
    if (parts.length > 1) return parts.map(h => { const d = document.createElement('div'); d.innerHTML = h; return clean(d.textContent); }).filter(Boolean);
    const t = textOf(el); return t ? [t] : [];
  };
  const capOf = box => {
    const el = box.querySelector('.table-wrap-title, .captions, header.article-table-caption, figcaption .caption, :scope > .caption, .table-label, [data-test=table-caption], .c-article-table b, figcaption, caption') ||
      [...box.querySelectorAll('p')].find(p => p.querySelector('b[id$=-label], b') && /^\s*(table|box)\b/i.test(p.textContent));
    return el ? textOf(el) : '';
  };
  document.querySelectorAll(TBOX).forEach(box => {
    if (box.parentElement && box.parentElement.closest(TBOX)) return;          // the outer box holds it
    if (isHiddenCopy(box) && !box.closest('.tableWrapper')) return;
    if (box.closest('nav, header.header, footer, .modal, .tpr, [class*=tpr__], .references, #references, .email-alerts')) return;
    const tbls = [...box.querySelectorAll('table')].filter(t => !isHiddenCopy(t) || t.closest('.tableWrapper'));
    let cap = capOf(box);
    const m = cap.match(/^((?:table|box|tab\.)\s*[A-Z]?\d*[A-Z]?(?:\.\d+)?)\s*[.:—–-]*\s*/i);
    if (!m && !tbls.some(t => t.querySelector('caption'))) return;            // not a numbered table (layout, peer review list…)
    const label = m ? clean(m[1]) : '', rest = m ? cap.slice(m[0].length) : cap;
    const notes = [...box.querySelectorAll('.notes, .table-wrap-foot, [class*=table-foot], .c-article-table-footer, .legend, .tableFooter')].filter(n => !n.parentElement.closest('.notes, .table-wrap-foot, [class*=table-foot]')).flatMap(noteLines);
    const remote = box.querySelector('a[href*="/tables/"]');
    let html = tbls.filter(t => clean(t.textContent).length > 0).map(cleanTable).join('');
    let img = '';
    if (!html) {                                                                // the table is a picture (older ASME papers)
      const im = box.querySelector('img');
      if (im) img = abs(im.getAttribute('data-src') || im.getAttribute('data-original') || im.getAttribute('src') || '');
      if (img.startsWith('data:')) img = '';
    }
    if (!html && !img && !remote) return;
    const key = (label + ' ' + rest).toLowerCase().slice(0, 120) || clean(box.textContent).slice(0, 200);
    if (seenTab.has(key)) return;
    seenTab.add(key);
    tables.push({ label, cap: rest, html, notes: [...new Set(notes)], img, remote: !html && !img && remote ? remote.href : '' }); tabEls.push(box);
  });

  // where each figure and table sits in the paper (figures and tables can be shown interleaved in this order)
  {
    const all = figEls.map((e, i) => [e, figures[i]]).concat(tabEls.map((e, i) => [e, tables[i]]));
    all.sort((a, b) => a[0] === b[0] ? 0 : (a[0].compareDocumentPosition(b[0]) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
    all.forEach(([, x], i) => { x.at = i; });
  }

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
    const own = textOf(a), box = a.closest('li,tr,td,[class*=item]');
    const m = (own + ' ' + (box ? textOf(box).replace(own, ' ') : '')).match(SIZE);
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
    } else if (/^https?:\/\/(dx\.)?doi\.org\/10\.\d+\/.+\/(data|suppdata|media)\d+$/i.test(u.split('#')[0])) {
      seenUrl.add(key);
      const par = textOf(a.parentElement || a), lt = clean(a.textContent);
      const before = lt && par.includes(lt) ? par.slice(0, par.indexOf(lt)) : par;
      const m = before.match(/([^.]*?(?:\.[a-z0-9]{2,4})?)\s*(?:is\s+)?available\s+(?:at|from)\s*:?\s*$/i);
      const label = m ? clean(m[1]).replace(/^[,;:\s]+/, '') : '';
      docs.push({ url: u, name: label || fileName(u), label: label || 'Supplementary data ' + fileName(u), kind: 'file', size: '' });
    } else if (!e && /\/article\/10\.\d{4,}\/[^/]+\/s\d+$/i.test(new URL(u).pathname)) {
      seenUrl.add(key);
      const around = textOf(a.parentElement || a).replace(u, '').replace(/^.*?(?:downloaded at:?|available at:?)\s*/i, '').replace(/^[\s,:;.]+/, '');
      const widgets = [...document.querySelectorAll('[data-testid=supplementary-file-name]')].map(w => clean(w.textContent));
      const mdpiIdx = docs.filter(d => d.mdpi).length;
      const wsize = widgets[mdpiIdx] && (widgets[mdpiIdx].match(SIZE) || []);
      docs.push({ url: u, name: fileName(u), label: around.slice(0, 160) || 'Supplementary file ' + fileName(u), kind: 'file', size: wsize && wsize[1] ? wsize[1] + ' ' + wsize[2].toUpperCase() : '', mdpi: true });
    } else if (!e && /\/suppl_file\/|downloadSupplement/i.test(u) && !isMainPdf(u)) {
      seenUrl.add(key);
      docs.push({ url: u, name: fileName(u), label: labelFor(a, fileName(u)), kind: 'file', size: sizeFor(a) });
    } else if (DOCX.test(e) && !isMainPdf(u) && (SUPPURL.test(u) || a.closest(SUPPCTX))) {
      seenUrl.add(key);
      const review = a.matches('.tpr__link') || /-rev-\d|peer.?review/i.test(u);
      docs.push({ url: u, name: fileName(u), label: (review ? 'Peer review: ' : '') + labelFor(a, fileName(u)), kind: e, size: sizeFor(a) });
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
  // publisher's PDF of the article
  let pdf = meta('citation_pdf_url') || (ieee && ieee.pdfUrl ? abs(ieee.pdfUrl) : '');
  if (!pdf) {
    const a = document.querySelector('a[href*="/doi/pdf/"], a[href*="/doi/epdf/"], a[href*="/doi/reader/"], a[href*="/stamp/stamp.jsp"], a[data-track-action*="download pdf" i], a.pdf-download, a[title="PDF" i], a[aria-label*="download pdf" i]');
    if (a) pdf = a.href;
  }
  if (!pdf) {                                                       // ScienceDirect builds its "View PDF" link from page data
    for (const sc of document.querySelectorAll('script:not([src])')) {
      const m = sc.textContent.match(/"queryParams":\{"md5":"(\w+)","pid":"([^"]+)"\},"pii":"(\w+)","pdfExtension":"(\/pdfft)"/);
      if (m) { pdf = location.origin + '/science/article/pii/' + m[3] + m[4] + '?md5=' + m[1] + '&pid=' + m[2]; break; }
    }
  }
  if (!pdf && doi && document.querySelector('.core-container, .article__body, .literatumAuthors')) pdf = location.origin + '/doi/pdf/' + doi;   // Atypon sites
  pdf = pdf ? abs(pdf) : '';                                         // (abs('') would be this page)

  return {
    pdf,
    textLen: ((document.body && document.body.innerText) || '').trim().length,     // ~0: the page came up empty (e.g. a proxy problem)
    url: location.href, title, authors, people, affs, notes, journal, date, doi, abstract, figures, tables, videos,
    embeds, docs, extracted: new Date().toISOString()
  };
})();
