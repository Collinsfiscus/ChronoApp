# ChronoApp

Your watch collection, beautifully kept.

A quiet, good-looking place to keep track of the watches you own, the ones you
want, and what you actually wear. Everything lives on your own device — no
account, no server, no limit on how many watches you can add.

---

## What it does

- **Add a watch in seconds.** Start typing a model or a reference number and the
  specifications fill themselves in from a built-in list of 75 well-known
  references. Everything stays editable, and anything not on the list you just
  type in yourself.
- **A live preview** of the card you are building, so you can see it before you save.
- **Photos** from your camera roll, stored on the device and downscaled so a
  collection of fifty watches doesn't fill your phone.
- **How you got it** — bought, gift, inherited or traded — with the date, what you
  paid, who it came from, condition and box & papers.
- **What it's worth.** Cost basis, current value, gain or loss per watch and across
  the collection.
- **Wear log.** Tap what you put on each day; see what you actually wear and the
  cost per wear.
- **Service history** and private notes per watch.
- **Wish list** with target prices and an at-a-glance marker when something is
  within reach.
- **Works offline** and installs to your phone's home screen like a real app.
- **Your data is yours.** One-tap JSON backup including photos, plus CSV export.

## Install it on your phone

1. Open <https://collinsfiscus.github.io/ChronoApp/> in your phone's browser.
2. **iPhone:** Share → *Add to Home Screen*.
   **Android:** menu → *Install app* / *Add to Home Screen*.
3. Open it from the home screen. It runs full screen and works with no signal.

> Your collection is stored in the browser's IndexedDB. Clearing site data for this
> URL erases it. Use **Settings → Export backup** now and then, and tap **Keep data
> safe from cleanup** to ask the browser not to evict it.

## Deploying it

Plain HTML, CSS and ES modules. No build step, no dependencies, nothing to install.

Push to `main` and enable **Settings → Pages → Source: GitHub Actions**. The
included workflow publishes the repository root on every push.

### Running it locally

```powershell
python -m http.server 8000
```

Then open <http://127.0.0.1:8000>. A server is needed — ES modules will not load
over `file://`.

---

## The reference list

[`data/catalog.json`](data/catalog.json) holds 75 well-known references with their
case dimensions, movements, water resistance, retail prices and rough market
estimates. It exists only to save you typing: when you pick a match, its values are
copied into the form and become yours to edit.

Adding your own is just editing that file — each entry is a flat object, and the
`meta` block at the top records when the prices were gathered.

**Market values are rough community estimates for a good-condition full set, not
appraisals.** Anything you type always overrides them, and you can turn the fallback
off entirely in **Settings → Use catalog estimates for value**.

## Project layout

```
index.html              app shell and inline icon sprite
css/app.css             the whole theme
js/
  app.js                routing and boot
  store.js              state, derived stats, export/import
  db.js                 IndexedDB wrapper (records + photo blobs)
  ui.js                 DOM helpers, formatting, sheets, toasts
  views/
    watchForm.js        the add / edit sheet
    collection.js       Own and Want grids
    detail.js           a single watch
    insights.js         Wear log and Stats
    settings.js         preferences, backup, restore
data/catalog.json       75 reference watches
sw.js                   offline caching
```

## Privacy

Nothing leaves your device. The app makes no network requests at all once it has
loaded — there is no analytics, no account and no sync.

## Licence

MIT — see [LICENSE](LICENSE).
