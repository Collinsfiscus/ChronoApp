# ChronoApp

Your watch collection, beautifully kept.

Paste a link from almost any watch site and ChronoApp reads the listing for you —
brand, model, reference, specs, price and the photo — then shows you exactly what
it found and where each value came from before anything is saved.

Everything lives on your own device. No account, no server, no row limits.

---

## What it does

- **Import by link.** Paste a Chrono24, WatchCharts, eBay, Hodinkee, Watchfinder,
  Bob's Watches, Jomashop or Crown & Caliber URL — or any Shopify storefront, or
  most other product pages — and the details are extracted automatically.
- **Shows its working.** Every imported field carries a small chip saying where it
  came from (`JSON-LD offer price`, `Chrono24 reference field`, `reference catalog`).
  Nothing is saved until you have looked at it.
- **Pulls the photo.** The listing image is downloaded and stored as your own copy,
  so it still shows after the listing is taken down.
- **Your collection first.** Value, cost basis, gain/loss, cost per wear, wear log,
  service history, notes, box & papers, and whether a watch was bought, gifted,
  inherited or traded.
- **Wish list** with target prices and an at-a-glance "at your price" marker.
- **Works offline** and installs to your phone's home screen as an app.
- **Your data is yours.** One-tap JSON backup including photos, plus CSV export.

## Install it on your phone

1. Open your GitHub Pages URL in the phone's browser.
2. **iPhone:** Share → *Add to Home Screen*.
   **Android:** menu → *Install app* / *Add to Home Screen*.
3. Open it from the home screen. It runs full screen and works offline.

On Android you can also **Share → ChronoApp** from a watch listing and the importer
opens with the link already filled in.

> Your collection is stored in the browser's IndexedDB. Clearing site data for this
> URL erases it. Use **Settings → Export backup** regularly, and tap **Keep data safe
> from cleanup** to ask the browser not to evict it.

---

## Setting up link import

A web page cannot read another website directly — browsers block cross-origin reads,
and watch sites do not send the header that would permit it. ChronoApp therefore
needs something to fetch the page on its behalf.

Out of the box it falls back to free public proxies. They work, but they are slow,
they rate-limit, and they see every URL you paste. **For accuracy and privacy, deploy
your own fetch Worker.** It is about thirty lines, free on Cloudflare's permanent free
tier, and it stores nothing.

### Deploy the Worker (about five minutes, free)

1. Create a free account at <https://dash.cloudflare.com/sign-up>.
2. Install the CLI and log in — you need [Node.js](https://nodejs.org) for this step:

   ```powershell
   npm install -g wrangler
   ```

   ```powershell
   wrangler login
   ```

3. From the `worker/` folder of this repository:

   ```powershell
   cd worker; wrangler deploy
   ```

4. Wrangler prints a URL such as `https://chronoapp-fetch.your-name.workers.dev`.
   Paste it into **ChronoApp → Settings → Your fetch Worker** and press **Test it**.

**No Node?** You can paste the Worker in through the dashboard instead: Cloudflare
dashboard → *Workers & Pages* → *Create* → *Start from Hello World* → *Deploy*, then
*Edit code*, replace everything with the contents of [`worker/index.js`](worker/index.js),
and click *Deploy*.

### Lock it to your own site (optional)

Once your app is on Pages, stop anyone else using your Worker's quota. In the
Cloudflare dashboard, open the Worker → *Settings* → *Variables* → add:

| Name              | Value                                   |
| ----------------- | --------------------------------------- |
| `ALLOWED_ORIGINS` | `https://YOUR-USERNAME.github.io`       |

### What the Worker does and does not do

- It fetches one page you asked for and returns its HTML, or one image as bytes.
- It sends browser-like headers, because many retailers serve a stripped or
  challenge page to an obvious bot — this is the main reason naive importers fail.
- It refuses anything that is not `http(s)`, and refuses private and loopback
  addresses so it cannot be used to probe a network.
- It keeps no logs, no database and no copy of anything.

---

## Deploy the app to GitHub Pages

The app is plain HTML, CSS and ES modules. There is no build step.

```powershell
git remote add origin https://github.com/YOUR-USERNAME/ChronoApp.git
```

```powershell
git push -u origin main
```

Then in the repository: **Settings → Pages → Source: Deploy from a branch →
`main` / `/ (root)` → Save**. The site appears at
`https://YOUR-USERNAME.github.io/ChronoApp/` within a minute or two.

A workflow is also included at `.github/workflows/pages.yml` if you would rather
deploy with GitHub Actions — choose **Source: GitHub Actions** instead.

### Running it locally

```powershell
python -m http.server 8000
```

Then open <http://127.0.0.1:8000>. A server is required: ES modules will not load
over `file://`.

---

## How the importer works

Accuracy comes from layering strategies rather than relying on any one of them.
Each strategy emits candidate values with a confidence score, and the highest
confidence wins per field.

| Confidence | Source                                                      |
| ---------- | ----------------------------------------------------------- |
| 0.95       | JSON-LD `Product` / schema.org structured data              |
| 0.80       | A parser written for that specific site, or its embedded app state |
| 0.65       | Microdata and OpenGraph tags                                |
| 0.45       | Labelled spec tables, and the page title                    |
| 0.25       | Patterns found in loose body text                           |

Then the result is cross-matched against [`data/catalog.json`](data/catalog.json),
75 well-known references with verified specifications. Listing pages are reliable
about *which* watch they are selling and unreliable about its specifications;
the catalog is the reverse. So identity and price come from the page, and the
specs come from the catalog whenever the reference matches.

If a page can't be read — some sites render entirely in JavaScript, which a plain
fetch cannot see — the importer says so plainly and offers **paste the page text**
instead, which always works.

### Prices

Market values in `data/catalog.json` are rough community estimates for a good-condition
full set, gathered as of the date in the file's `meta.pricesAsOf`. **They are not
appraisals.** Anything you type yourself always overrides them, and the figure on a
listing you import is used in preference to the catalog estimate.

---

## Project layout

```
index.html              app shell and inline icon sprite
css/app.css             the whole theme
js/
  app.js                routing and boot
  store.js              state, derived stats, export/import
  db.js                 IndexedDB wrapper (records + photo blobs)
  ui.js                 DOM helpers, formatting, sheets, toasts
  import/
    index.js            pipeline: fetch → parse → match → draft
    fetchPage.js        transports: your Worker, proxies, pasted text
    extract.js          the layered extraction strategies
    sites.js            per-site parsers + Shopify/app-state miners
  views/                collection, detail, insights, settings, import
data/catalog.json       75 reference watches with specs and price estimates
worker/index.js         the Cloudflare fetch Worker
sw.js                   offline caching of the app shell
```

## Privacy

- Your collection, photos and notes never leave your device.
- The only outbound requests are to fetch a page you explicitly pasted, and the
  image on it.
- With your own Worker, only you can see which links you looked up. With the
  public-proxy fallback, that proxy sees the URL — turn it off in Settings if you
  would rather it did not.

## Licence

MIT — see [LICENSE](LICENSE).
