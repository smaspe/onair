# ONAIR

A TV tracker. It remembers which episode you have seen, what you thought of a show, and when the
next episode airs.

<https://github.com/smaspe/onair>

![The Available tab: one poster per show, with the count of unseen episodes](screenshot-shelf.png)

## What it does

One shelf of posters, and a tab for each state a tracked show can be in:

- **Available** — you have started the show, and an episode has aired that you have not seen.
- **Watch list** — episodes have aired, and you have watched none of them.
- **Coming up** — nothing to watch, and a date for the next one.
- **Caught up** — nothing to watch, the show is still running, and no date yet.
- **Finished** — the show is over.
- **Dropped** — you stopped watching.
- **Discover** — what the shows you watch suggest, and which of your shows suggested it.

A poster shows the count of what has aired and you have not seen, how far through the run you
are, and how long ago the last episode arrived. Opening one gives a sheet: the artwork, what
everyone made of each season, and the seasons themselves. Pressing an episode marks it, and
pressing it again clears it. Nothing else is touched: you can skip an episode, come back to it
later, and watch a series in whatever order it reached you. When you mark one while earlier
episodes are unmarked, the sheet offers to mark those too.

![A show opened: progress, next air date, your rating, a score per season, and the episodes](screenshot-show.png)

**Find a show** (⌘K) searches TMDB. A result opens the same sheet, with a button to track the
show, and a show you already track says so in the list.

![The search over the shelf](screenshot-search.png)

**Discover** ranks a suggestion by the ratings you gave the shows that made it, then by what
everyone else on TMDB thinks of it. A show you rate low counts against what it suggests.

<p>
  <img src="screenshot-discover.png" alt="The Discover tab" width="68%">
  <img src="screenshot-mobile.png" alt="The shelf on a phone" width="28%">
</p>

A special is listed at the end of the season it aired after, and it counts as an episode left
to watch: a show with an unwatched special stays in **Available**. The tally of a season shows
its specials beside its episodes: `6+1` is six episodes and one special.

Bloopers, interviews and other extras are left out, for a show that TVmaze knows. **Show
extras**, under the shelf, lists them in a fold under the specials.

A show is called by its original title, with the English title beside it on the sheet, and
its poster is the one made for that language when TMDB has one. **English titles**, under the
shelf, swaps the two titles and shows the English poster.

It works with no account, and it works with no network.

## How it works

A page with no build step — **no bundler, no framework compilation**. The files in `public/`
are the files the browser runs. One Cloudflare Worker in `worker/` serves them and answers
`/api` with show data, so the app runs under wrangler rather than a file server.

- **Alpine provides the reactivity.** `public/vendor/` contains a copy of Alpine, of the QR
  code generator and of the font, each with its licence, so the page loads code and fonts from
  this origin only.
- **One page, and the hash is the route.** `public/index.html` contains every view and
  `public/shelf.js` is the component behind it. A tab is `/#/discover` and an open show is
  `/#/show/1399`, so Back closes a show and returns to the tab before. The server and the
  service worker see `/` for each of them.
- **Show data comes from TMDB and is never stored.** Only the watch progress is kept, so every
  load asks TMDB what a show is. This is why the service worker below matters.
- **The watch progress is stored in `localStorage`**, with export and import beneath the shelf.
- **A sync code adds a second copy** in a Cloudflare D1 database, one row per show. Every
  browser that has the code reads and writes the same rows, and a change that cannot be sent is
  remembered until it can be.
- **A service worker stores the page, the TMDB answers and the artwork**, so a browser with no
  network still has a shelf rather than a list of ids.

| | |
| --- | --- |
| `public/index.html` | Every view |
| `public/shelf.js` | The component: tabs, the sheet, search, the theme |
| `public/first.js` | The theme before the first paint, and the registration of the service worker |
| `public/sw.js` | The three caches, and noticing a newer version |
| `public/_headers` | The policy for which scripts run |
| `public/js/` | The library, the sync dialog, TMDB, the sync routes, export and import |
| `public/js/model/` | Progress arithmetic, what state a show is in, how titles are filed, the sync code, the merge rules, and the recommendation formula |
| `public/vendor/` | Alpine 3.17.0 as esm.sh builds it, `dist/qrcode.mjs` of qrcode-generator 2.0.4 from npm, Hanken Grotesk v12 from Google Fonts, and their licences |
| `worker/` | The static files, the `/api` proxy and the sync routes |
| `migrations/` | The D1 table of the sync routes |
| `test/` | The tests of the sync routes, of each file in `public/js/model/`, and of the file list of the service worker |

## Running it

```bash
npx wrangler dev
```

Then open <http://localhost:8787>.

Wrangler runs both halves: the files, and the Worker that answers `/api`. It needs the TMDB
key in `.dev.vars`, which git ignores:

```
TMDB_KEY=your-tmdb-v3-key
```

The sync routes store their rows in a D1 database. Wrangler keeps a local one under
`.wrangler/`, and the table has to be made in it once:

```bash
npx wrangler d1 migrations apply onair --local
```

Deployed at <https://onair.smaspe.workers.dev>. [architecture/hosting.md](architecture/hosting.md)
describes the hosting.

### Tests

```bash
npm run test
```

The tests run on `node --test` and have no dependency. The Worker's routes are tested against
the SQLite that Node contains, built from the file in `migrations/`. The Worker reads a time
with `Temporal`, which Node 22 has only with the flag `--harmony-temporal`, so the script passes
that flag. Node 26 has `Temporal` with no flag, and it accepts the flag. The tests pass on Node
22.23 and on Node 26.13. `.nvmrc` states the Node version that a build at Cloudflare uses.

### The service worker while you work

The page is answered from the copy the worker stored, so an edit appears on the next load and
the running page offers to start again. To work without it, unregister the worker in the
browser's application panel, or empty the caches from the console:

```js
caches.keys().then((names) => names.forEach((name) => caches.delete(name)));
```

### The images that are not SVG

Social cards and home screen icons have to be raster images, so four PNGs are generated by
hand from `public/og.svg` and `public/mark.svg` and committed beside them. There is no build
step to do it: run the commands in that order when either source changes.

**This needs librsvg.** ImageMagick draws SVG with its own renderer unless librsvg is present,
and that renderer ignores `fill="none"` and picks its own fonts: the arcs of the mark come out
as filled grey blobs, the rule around ON AIR disappears, and the words are set in a serif.
`magick -version` lists `rsvg` among the delegates when it is there.

```bash
brew install librsvg
```

`rsvg-convert` then draws each file at an exact size, and keeps the background transparent:

```bash
rsvg-convert -w 1200 -h 630 public/og.svg -o public/og.png
```

```bash
rsvg-convert -w 192 -h 192 public/mark.svg -o public/icon-192.png
```

```bash
rsvg-convert -w 512 -h 512 public/mark.svg -o public/icon-512.png
```

```bash
rsvg-convert -w 180 -h 180 -b '#0f1214' public/mark.svg -o public/apple-touch-icon.png
```

Without librsvg, macOS draws the same file correctly through QuickLook, at the cost of a square
canvas and a white background:

```bash
qlmanage -t -s 1024 -o . public/mark.svg
```

That writes `mark.svg.png`, which `magick` then resizes. It suits the mark, which is square. It
does not suit the social card, which is not.

## Documents

**[architecture/](architecture/README.md)** is where to start. It shows what the system looks
like and indexes the hosting, the TMDB proxy, the user data, the sync code and the
recommendation formula.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB.

Which specials of a show are significant comes from [TVmaze](https://www.tvmaze.com), under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

The screenshots show made-up seasons, episodes, dates and ratings. The posters are from the open
movies of the Blender Foundation and Blender Studio, and from the Pepper&Carrot animation of the
Morevna Project, taken from Wikimedia Commons:

- [Big Buck Bunny](https://commons.wikimedia.org/wiki/File:Peach_Bunny_Poster.jpg), CC BY 3.0, and
  [the rodents](https://commons.wikimedia.org/wiki/File:Peach_poster_rodents.jpg), CC BY 2.5,
  Blender Foundation
- [Sintel](https://commons.wikimedia.org/wiki/File:Sintel_poster.jpg), CC BY 3.0, Blender Foundation
- [Tears of Steel](https://commons.wikimedia.org/wiki/File:Tos-poster.png), CC BY 3.0, Blender Foundation
- [Cosmos Laundromat](https://commons.wikimedia.org/wiki/File:Cosmos_Laundromat_Victor_Poster.jpg),
  CC BY 3.0, Blender Foundation
- [Elephants Dream](https://commons.wikimedia.org/wiki/File:ElephantsDreamPoster.jpg), CC BY 4.0,
  Bassam Kurdali, Andy Goralczyk and the Blender Foundation
- [Spring](https://commons.wikimedia.org/wiki/File:Spring2019AlphaPosterBlender.jpg), CC BY 4.0,
  Blender Foundation
- [Sprite Fright](https://commons.wikimedia.org/wiki/File:Sprite_Fright-movie_poster.jpg) and
  [Charge](https://commons.wikimedia.org/wiki/File:Charge-movie_poster.jpg), CC BY 4.0, Blender Studio
- [Coffee Run](https://commons.wikimedia.org/wiki/File:Coffee_Run-movie_poster.png) and
  [The Daily Dweebs](https://commons.wikimedia.org/wiki/File:The_Daily_Dweebs-movie_poster.png),
  CC BY 4.0, Hjalti Hjalmarsson
- [Pepper&Carrot](https://commons.wikimedia.org/wiki/File:Morevna_Project_-_Pepper%26Carrot_(animated_comic)_-_Episode_6_-_The_Potion_Contest_-_Poster.png),
  CC BY 4.0, Morevna Project and David Revoy
