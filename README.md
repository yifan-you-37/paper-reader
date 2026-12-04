# Paper Reader

A Chrome extension for reading journal articles. Click the toolbar button on an article page and a reader tab opens next to it with:

- title, authors, journal, date and DOI
- the abstract
- every figure at full size with its caption (click a figure to open the full-resolution image)
- the supplementary videos in a grid, each paused at its halfway frame, with Play all / Pause all / All to middle / All to start
- the supplementary documents: PDFs shown inline, Word (.docx) files converted to readable text, zips unpacked in the browser

Shortcut: **Alt+Shift+R**.

## Publishers it has been written against

| Publisher | Notes |
|---|---|
| PNAS | videos and the SI Appendix PDF |
| Science / Science Robotics | supplementary movies, movie zips (one click; they can be 100+ MB), and in-article movies from Science's Cadmore player as direct MP4s |
| Wiley (Advanced Materials, Advanced Science, …) | videos and Supporting Information .docx |
| Nature / Nature Communications | supplementary movies, PDFs and source-data zips |
| Sage (IJRR, Soft Robotics) | streaming videos are fetched as MP4 where possible, otherwise Sage's own player is embedded |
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
- **"Could not load it here":** the publisher refused the download from the extension. Use **Open in tab**.
- **No videos found:** some journals list supplementary files on a separate page. Open that page and click the button there.
- **.avi files:** Chrome can't play them; the card links to the download.

## Files

- `extract.js` runs in the article tab and collects metadata, figures, videos and supplementary links.
- `viewer.html`, `viewer.js`, `viewer.css` build the reader tab.
- `background.js` handles the toolbar button.
- `zip.js` is a small zip reader used to unpack movie zips in the browser.
- `mammoth.browser.min.js` is [mammoth.js](https://github.com/mwilliamson/mammoth.js) 1.13.0, used to convert .docx files (BSD 2-Clause, see `THIRD_PARTY_NOTICES.md`).
