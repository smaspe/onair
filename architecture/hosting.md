# Hosting

Cloudflare serves the page, proxies TMDB and stores the libraries. One Worker does all three
jobs.

## One Worker, one origin

A Worker can hold a directory of static files and run code. A request that matches a file is
served from the file and never runs the Worker. A request that matches a route in
`run_worker_first` runs the Worker instead. Under `/api`, the Worker answers `/api/sync` from
the database and forwards the other paths to TMDB.

```jsonc
"assets": {
  "directory": "./public",
  "binding": "ASSETS",
  "not_found_handling": "404-page",
  "run_worker_first": ["/api/*"]
}
```

That puts the page and its API on one origin. Three things follow:

- **No CORS between them.** The client calls `/api/...`, a same-origin path.
- **One deploy and one address.** The page and the proxy cannot drift apart.
- **A static file does not run the Worker.** [Limits](#limits) says what that means for the
  request limit.

## Which scripts run

`public/_headers` gives every static file one header:

```
Content-Security-Policy: script-src 'self' 'unsafe-eval'
```

A script runs only when it is a file of this origin. A script that is written in the page does
not run, and a script from another origin does not run. For that reason the page has no inline
script: the theme and the registration of the service worker are in `public/first.js`.

`'unsafe-eval'` is for Alpine, which runs each expression of the page as code. So the policy
does not stop an Alpine expression that reaches the page in injected markup.

Cloudflare adds the header to the files in `public/` and not to an answer of the Worker. The
answers under `/api` are JSON, which no browser runs.

## The database

The rows of every library are in one D1 database, `onair`, which the Worker reaches through
the binding of the same name. [user-data.md](user-data.md) has the schema and the routes.

```jsonc
"d1_databases": [
  { "binding": "onair", "database_name": "onair" }
]
```

The id of the database is not in the repository. Wrangler finds the database by its name when
it deploys and when it applies a migration.

A file in `migrations/` is applied with `wrangler d1 migrations apply onair --remote`. A deploy
does not apply it, so a migration that the Worker code needs is applied before that code is
deployed.

## Caching

| Tier | Lives in | Skips | Controlled by |
| --- | --- | --- | --- |
| Service worker | the user's device | everything, including being online | `public/sw.js` |
| Browser cache | the user's device | the network | the `Cache-Control` the Worker returns |
| Workers Cache | a Cloudflare data centre | the Worker and TMDB | the same header, plus `cache.enabled` |
| Posters | browser and Cloudflare | everything | TMDB's own headers |

Workers Cache runs **in front of** the Worker, so a hit returns the response and the code
never executes. The cache key is the request path, the entrypoint, `ctx.props` and the Worker
version, so every deploy starts with a cold cache. The key contains no `Authorization` header.
That fits the TMDB proxy, which does not authenticate.

The sync routes are in none of these tiers. A request for them has an `Authorization` header,
and Workers Cache does not answer such a request from the cache. Every answer of the routes
also says `no-store`, which the browser cache and the service worker obey.

A hit saves the CPU time and the call to TMDB. [Limits](#limits) says whether it counts against
the request limit.

The Cloudflare cache is per data centre, so a show is fetched once per data centre per TTL,
not once for the world. Tiered Cache removes that, but it needs a zone and a caching path
through `fetch()` rather than the Cache API. Reach for it when the volume justifies it.

The service worker tier is the widest of the four: it answers without a network at all. What it
keeps and how it decides is in [offline.md](offline.md).

## Logs

Cloudflare stores the lines that the Worker writes with `console`, and the dashboard of the
Worker shows them.

```jsonc
"observability": {
  "enabled": true,
  "logs": { "invocation_logs": false }
}
```

The Worker writes a line in three cases:

- TMDB answers with an error that is not a 404. The line states the path and not the
  query.
- A sync route refuses a body with 400. The line states the id of the show.
- The database fails.

No line states a sync code or a library. Cloudflare can also store a log of each request, and
`invocation_logs` turns that off: such a log contains the request, and a request to a sync
route has the sync code in its `Authorization` header.

On the free plan Cloudflare stores 0.5 GB of logs a day and keeps them for seven days. At that
limit it stores no new line until 00:00 UTC.

## Limits

The free plan gives 100,000 requests a day and 10ms of CPU per invocation. At the limit,
Cloudflare answers with error 1027 or does not run the Worker, as the route is set.

The Cloudflare pages do not state what the free plan counts as a request when the cache is on.
Two rules are possible:

- **Each request counts.** The Cloudflare page for the cache says that with the cache on, each
  request is charged at the standard rate, and it lists a static file and a cache hit. That
  page describes the charge of a paid plan.
- **Each run of the Worker counts.** The request figure on the overview of the dashboard
  counted this on 2026-11-16. The Worker ran 145 times for 1,590 requests, and the figure rose
  by 148. For 19 cache hits it did not rise.

Under the first rule, an open of the page costs up to 24 requests before it asks for a show:
the service worker reads each file of the shell again, at most once a minute. The limit is
then about 4,000 opens a day. Under the second rule, a static file and a cache hit cost
nothing, and a reader costs one run for each `/api` request that the browser cache and the
Cloudflare cache both miss.

Under both rules the sync routes count: a browser with a sync code makes one request for each
read of its library and one for each change, and no cache removes them.

D1 on the free plan gives 5 million rows read and 100,000 rows written a day, and 500 MB for
one database.

## Address

`wrangler deploy` returns `https://onair.<subdomain>.workers.dev`, free and enough to run the
whole app. A domain of your own can wait.
