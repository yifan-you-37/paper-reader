# Paper Reader

A Chrome extension for reading journal articles. Click the toolbar button on an article page and a reader tab opens next to it with:

- title, journal, date and DOI
- authors with their affiliations (numbered), corresponding authors (✉, linked to their email when the page gives it), equal contributions (†) and ORCID links
- the abstract
- every figure at full size with its caption (click a figure to open the full-resolution image)
- the supplementary videos in a grid (shown before the figures), each paused at its halfway frame, with Play all / Pause all / All to middle / All to start. A **Size** slider with S / M / L / 1 presets sets the tile size (1 = one video per row). It starts at L for up to 4 videos, M for 5–6 and S for more; a size you pick applies to that paper only. The first **Play all** starts every video a few seconds in (5 by default, changeable in Settings); after that it plays from wherever each video is.
- the tables, as real tables you can scroll and copy from (with their footnotes). Springer and Nature keep each table on its own page, so the reader fetches those; older papers that publish tables as pictures (e.g. ASME) show the picture. Tables that exist only inside the PDF are not extracted.
- the supplementary documents: PDFs shown inline, Word (.docx) files converted to readable text, zips unpacked in the browser. Zips are looked into before downloading: if they contain videos (whatever the zip is called) they go to the Videos section, and PDFs or Word files inside get their own viewer.

Shortcut: **Alt+Shift+R**.

In the reader, **Original** takes you to the publisher's page (switching to its tab if it is still open), **PDF** opens the publisher's PDF in a new tab, and the browser's **Back** button returns to the publisher's page.

The toolbar icon is **coloured** when the page has figures, videos or supplementary files for the reader, and **grey** when it doesn't (hover over it to see what was found).

You can click the button while the article is still loading: the reader tab opens straight away, shows what it is waiting for, and fills in once the publisher's page is ready. While videos and documents are still downloading, the top bar shows **Still loading: …**.

## Figures and videos

- **Full-screen figures:** click a figure (or a table shown as a picture) to see it over the page with its caption. Scroll or pinch to zoom, drag to move around, double-click for fit ↔ zoomed in; **← →** for the other figures, **+ / −** zoom, **0** fit, **1** actual size, **c** hide the caption, **f** whole screen, **Esc** closes and leaves you at that figure in the paper. ⤓ downloads the image.
- **Figure strip:** a row of small figures under the Figures heading; click one to open it full screen.
- **Video controls** under each video: one frame back / forward (**,** **.** for the video under the pointer), speed (¼× ½× 1× 2×, **< >**), loop on/off, full screen. **Speed** next to Play all sets every video at once.

## Settings

Click **Settings** in the reader (or right-click the toolbar button → Options):

- **Theme:** follow system, light or dark.
- **Open the reader automatically:** when you open a journal article that has figures, videos or supplementary files (coloured icon), the reader opens by itself; pages with nothing to show are left alone. Choose whether it **replaces the article tab** or **opens in a new tab and switches to it**, keeping the publisher's page open behind it. **Original** in the reader shows the publisher's page in the same tab without switching back, and the back button works as usual.
- **Load movie zips automatically, whatever their size:** off by default, so zips over 80 MB wait for a click.
- **Also on PubMed, PMC, ResearchGate and similar sites:** with auto-open on, the tab first goes to the publisher's page (via the paper's DOI) and opens the reader there.

On PubMed, PMC, Europe PMC, ResearchGate, Semantic Scholar and similar sites, clicking the button always goes to the publisher's page first, because the figures, videos and supplements live there.

## Paper feeds

An Inoreader-style column view of your journal feeds: feeds on the left, articles in the middle, the reader on the right.
Open it by right-clicking the toolbar icon → **Open paper feeds**, from the **Feeds** link in the reader, or from Settings.
**Manage feeds** (in the left column, or from Settings) is where feeds are set up; everything there stays in your browser:
- **Your feeds**: every feed you have, in your order (drag ⠿), each with a switch to hide it from Paper Feeds, a name you can change, and its description.
- **Add feeds**: a feed address (RSS or Atom) or a list of feeds (a `feeds.json` like robofeed's, or an OPML file); feeds in a list are added, renamed and removed as the list changes.
- **Zotero collections**: paste a read-only Zotero API key, then tick collections in the tree. A collection can include its subcollections, and a subcollection can be added on its own. Its papers show up as a feed, newest additions first, and the feed follows the collection: papers you add appear, papers you remove go. Refreshing asks Zotero only for changes.
- **Your saved copies**: if Zotero syncs your files to WebDAV (pCloud US/EU, or any address), Zotero papers get a **My PDF** button (f) that opens your own stored PDF, or **Saved page** when Zotero saved a web page snapshot instead (shown with its images and styles, scripts removed). A Zotero paper with a stored copy but no DOI opens it straight away in the reader pane, and so does one whose linked page can't be read or isn't an article. A publisher page that is an article but has no figures (for example a paywalled abstract page) still opens in the reader. Files are fetched only when you open them.
- **Journal names** on article cards are short forms (Sci Rob, PNAS, RA-L, T-RO, IJRR, JMR, ICRA, …): a built-in list first, then Zotero's Journal Abbr field, then an automatic abbreviation.

- The left column lists your feeds (Zotero collections have a red **Z**); a feed's description shows above its articles. Each article shows its title, where and when it was published, and for Zotero papers when you added it.
- Clicking an article shows the feed's abstract and figures at once. Meanwhile the publisher's page is loaded in an invisible frame inside the feeds page and read; pages that refuse that are opened as a background tab in a collapsed "Paper Reader" tab group and closed again; the full reader (videos, supplements) then replaces the preview.
- Publishers whose pages refuse the invisible frame (bot checks, or the article missing because the frame isn't logged in) are remembered for two weeks; their articles go straight to the background tab. The **Memory** box shows how many, with a **forget** link.
- The next two articles in the list are read ahead, so they open instantly ("ready" in the list).
- Only the last 3 articles you opened stay loaded. Older ones are unloaded, so their videos stop using memory.
- A feed only lists its newest articles. Unread articles that drop off it are kept (up to 300 per feed, for 90 days); read ones go once they leave the feed.
- The **Memory** box shows how many articles are loaded, the files they hold in memory, and the space used for saved data.
- **Mark unread** (m), **Star** (s) and **Archive** (e) sit above the reader and on each article when you hover it. Archive hides an article from your feeds and moves on to the next one; it stays in **Archive**, where you can move it back. Starred and archived articles are kept even after they leave the feed. Archiving and "All read" can be undone from the message that pops up.
- Search (/) filters titles, authors and abstracts; sort newest or oldest first; **Reader in tab** (v) opens the reader in its own tab; **Copy link** copies the DOI link.
- ⚙ Settings can hide the unread counts and the number of archived articles.
- **⚙ Settings** in the left column: how many articles stay loaded, how many are read ahead, how many publisher pages are read at once, how many articles' details are remembered, how long unread articles are kept after they leave a feed, the refresh interval, marking read on open, and showing the Memory box (or hide it with its ×).
- Read/unread marks are kept in the extension (not synced with Inoreader). Press **?** for all keyboard shortcuts.
## Publishers it has been written against

| Publisher | Notes |
|---|---|
| PNAS | videos and the SI Appendix PDF |
| Science / Science Robotics | supplementary movies, movie zips (one click; they can be 100+ MB), and in-article movies from Science's Cadmore player as direct MP4s |
| Wiley (Advanced Materials, Advanced Science, …) | videos and Supporting Information .docx |
| Nature / Nature Communications | supplementary movies, PDFs and source-data zips |
| JAMA Network | full-size figures with their numbers, the structured abstract, supplements |
| ScienceDirect (Elsevier) | high-resolution figures, authors with affiliations and the corresponding author, the PDF link |
| AJPH (and other older Atypon sites) | authors, affiliations from the "are with the…" note, the corresponding author's email |
| Wiley | transparent peer review files are listed as "Peer review: …", apart from real supplements |
| ASME Digital Collection (and other Silverchair sites) | full-size figures with their numbers, authors with affiliations and emails |
| Sage (IJRR, Soft Robotics) | streaming videos are fetched as MP4 where possible, otherwise Sage's own player is embedded; supplementary files without a file extension are identified (video, PDF, Word, zip) and shown accordingly |
| Taylor & Francis (Advanced Robotics, …) | authors with affiliations and corresponding email, figures, supplementary video |
| MDPI (Applied Sciences, …) | authors with numbered affiliations and corresponding/equal-contribution marks, figures, supplementary zip linked as ".../s1" |
| IOPscience (Bioinspiration & Biomimetics, Smart Materials and Structures, …) | authors with affiliations and corresponding email, high-resolution figures, supplementary movies linked as doi.org/…/data1 (direct file or landing page) |
| IEEE Xplore | opens the Supplemental Items dropdown by itself and loads the multimedia zip |

Other sites that use standard `citation_*` metadata and `<figure>` markup usually work too.

## Install

1. Clone this repository somewhere permanent (Chrome loads the extension from this folder, so don't move or delete it afterwards):
   ```
   git clone https://github.com/yifan-you-37/paper-reader.git
   ```
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `paper-reader` folder.
4. Pin Paper Reader from the puzzle-piece menu.

Chrome warns that the extension can read data on all sites and can change network headers. It needs the first to download supplementary files from publisher file servers. The second is used only inside the reader tab, so that video players which refuse to be embedded outside the publisher's site (such as Science's Cadmore player) can still play there. It only reads a page when you click its button, and nothing is sent anywhere except the requests to the publisher's own files and a version check against this repository.

## Updating

When a newer version is on GitHub, a yellow **Update available** label appears at the top of the reader tab.

1. In the `paper-reader` folder run `git pull` (or click **Pull** in GitHub Desktop).
2. Open `chrome://extensions` and click the reload arrow on the Paper Reader card.

## Troubleshooting

- **Red "!" on the button:** the page couldn't be read (for example a `chrome://` page or a PDF). Hover over the button for the reason.
- **"Could not load it here":** the publisher refused the download. Some sites (science.org, sagepub.com) only allow downloads from their own page, so the reader fetches through the publisher's tab when it is still open. When the reader replaced that tab, it loads the publisher's page invisibly inside the reader and fetches from there; only if that fails does it open the page as a background tab in a collapsed "Paper Reader" tab group, closed again after 45 seconds idle. If all of that fails, use **Open in tab**.
- **No videos found:** some journals list supplementary files on a separate page. Open that page and click the button there.
- **.avi files:** Chrome can't play them; the card links to the download.

## Where downloaded files go

Nothing is saved to your disk unless you click a download or Save link. Videos, PDFs, Word files and zips that the reader fetches are kept in the reader tab's memory and are freed when you close that tab. The article details (title, authors, links) are kept in Chrome's temporary session storage so the tab can be reloaded; only the 30 most recent are kept, and all of it is cleared when Chrome quits. Files played straight from the publisher can also sit in Chrome's normal browser cache, as with any website.

## Files

- `extract.js` runs in the article tab and collects metadata, figures, videos and supplementary links.
- `viewer.html`, `viewer.js`, `viewer.css` build the reader tab.
- `background.js` handles the toolbar button, auto-open, and the jump from PubMed/ResearchGate to the publisher.
- `framefetch.js` runs only inside the reader's hidden publisher frame and downloads files the publisher blocks from elsewhere.
- `detect.js` runs on every page and only reports whether it looks like a journal article (it reads the page's citation tags; nothing is sent anywhere).
- `options.html`, `options.js`, `theme.js` are the settings page and theme switching.
- `feeds.html`, `feeds.js`, `feeds.css` are Paper Feeds; `manage.html`, `manage.js`, `manage.css` are Manage feeds.
- `feedlib.js` is shared by both: feed lists, feed order, Zotero collections (Zotero web API) and your stored PDFs (WebDAV).
- `zip.js` is a small zip reader used to unpack movie zips and Zotero's stored files in the browser.
- `mammoth.browser.min.js` is [mammoth.js](https://github.com/mwilliamson/mammoth.js) 1.13.0, used to convert .docx files (BSD 2-Clause, see `THIRD_PARTY_NOTICES.md`).

## Library proxy

Settings › **Library proxy** tab (on by default, Berkeley's prefix `https://libproxy.berkeley.edu/login?qurl=`). Articles opened from Paper Feeds, the publisher button and the background reads go through the prefix, so they open with your library access; open-access sites and DOI prefixes in the "don't use the proxy for" list (arXiv, PMC, MDPI, Frontiers, PLOS, …) open directly. You can change the prefix for another library's EZproxy.

Sign-in is never done for you and never happens out of sight. When Paper Feeds opens it checks whether you're signed in to the proxy; if not, or if a background read lands on the sign-in page, reads pause, a red **Library sign-in needed** banner appears (and a red **!** on the toolbar icon), and **Sign in** opens the sign-in page in a normal tab. Once you're through, that tab closes, you're back in Paper Feeds, and the waiting articles are read.

Some publishers (IEEE Xplore especially) sometimes come back as an empty page through the proxy. Paper Reader says so: in Paper Feeds the article pane offers **Read it without the proxy**, **Always skip the proxy for** that site (adds the site and its DOI prefix to the skip list), or opening it in a tab; on a page you opened yourself, a small notice offers the same plus **Reload**.

Whenever a read through the proxy fails (an empty page, or the proxy's own error such as a site it isn't set up for), the pane says what went wrong and still shows what the feed itself provides (title, authors, abstract, publisher link), with **Try again** and **Read it without the proxy**.

## Background reading

Paper Feeds reads articles in an invisible frame first; papers read that way never get a tab. Only when that can't work (bot checks, sites that refuse frames, pages that need your sign-in cookies) does a paper get a background tab: it opens inside the collapsed **Paper Reader** group at the start of the tab bar (after pinned tabs) and closes when the paper has been read. The group itself stays: Chrome removes a group with its last tab, so one small placeholder tab keeps it there (you don't see it while the group is collapsed).

## Reader layout

Settings › Reader › **Reader layout**: hide the **Videos** section if you don't need it (movie zips are then listed with the other supplementary files), and show **figures and tables together** in the order they appear in the paper (the default) or in separate Figures and Tables sections.

## Settings

One page with four tabs (the reader's **Settings** link opens it on Reader; **Manage feeds** and ⚙ in Paper Feeds open it on Feeds):

- **Reader**: theme, opening articles automatically, reader layout (videos, figures and tables together or apart), video options.
- **Feeds**: your feeds (order, names, show/hide), adding feeds and feed lists, and the Paper Feeds page itself (refresh, unread counts, read-ahead, memory, old articles).
- **Zotero**: Zotero collections and the WebDAV login for your own PDFs.
- **Library proxy**: the proxy prefix and the sites that skip it.

## Paper Feeds layout

Drag the borders between the columns to resize the feed list and the article list (double-click a border for the default width); the widths are remembered. Drag the feed list narrow and it folds away behind ☰; a narrow article list drops thumbnails, then the second line. In a narrow window (under 900 px) the feeds fold away by themselves and ☰ slides them over the list.
