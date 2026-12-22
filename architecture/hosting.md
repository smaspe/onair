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
- **A static file does not run the Worker.** It does not count against the request limit:
  [Limits](#limits).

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

A hit saves the CPU time and the call to TMDB. It does not count against the request limit
either: [Limits](#limits). The cache is what keeps the number of runs low.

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

Cloudflare states the limits of the free plan on its pages. The tests in `limits/` measured
what Cloudflare applied to this account on 2026-12-14, 2026-12-15 and 2026-12-17. The two
differ in several places, and Cloudflare can change what it applies.

**Requests.** The free plan gives 100,000 requests a day. Cloudflare counts a request when the
Worker runs. A static file and a cache hit do not count.

On 2026-12-17 the tests sent 200,000 requests for a static file, then 200,000 requests that
the cache answered, then 200,000 requests that each ran the Worker. The dashboard of the
Worker showed 200,000 runs for the third group and not more than 25 for each of the two
others. The billing page compares one figure with the limit, and after the three groups it
showed 201,346 of 100,000.

So a reader costs one request of the limit for each `/api` request that the browser cache and
the Cloudflare cache both miss, and an open of the page that the caches answer costs nothing.
The sync routes always count: a browser with a sync code makes one request for each read of
its library and one for each change, and no cache removes them.

The Cloudflare page for the cache says that with the cache on, each request is charged at the
standard rate, and it lists a static file and a cache hit. That page describes the charge of
a paid plan.

The Cloudflare pages say that at the limit, Cloudflare answers with error 1027 or does not run
the Worker, as the route is set. In the tests Cloudflare did not apply the limit. The Worker
ran more than 120,000 times on each of the first two days, and 200,000 times in 7 minutes on
the third. Cloudflare did not refuse any request on the three days. On the second day the
100,000th run was at 00:35 UTC, so the limit had more than 23 hours to apply. On the third
day the 200,000th run was at 15:55 UTC, and every request got its answer until 00:00 UTC. So
the tests do not show what a request gets at the limit. They did not go above 202,000 runs in
a day. About 1,500 requests a second from one machine did not get any refusal.

**CPU.** The free plan gives 10 ms of CPU for one run of the Worker. Cloudflare does not apply
that limit to each run. A lone run that used 1,168 ms passed, and Cloudflare stopped a run at
about 1.9 s. 60 runs of about 100 ms, one every 15 seconds, all passed. The limit applies when
long runs follow one another: after 16 to 32 runs of about 100 ms without a pause, Cloudflare
stopped every run at 10 ms. It still did so 20 minutes later, and a deploy ended it. In that
time a run under 10 ms passes. Cloudflare decides this for each instance of the Worker, and at
least two instances answer the requests, so one request can pass while the next one is stopped.

With the cache on, as ONAIR has it, the answer for a stopped run is a 503 with an empty body.
With the cache off it is a 503 with the page of error 1102.

A wait is not CPU time. A timer of 30 seconds cost 1 ms, 50 requests to another site cost 10
to 18 ms, and a database query that took 193 ms cost 2 ms.

The sync routes cost this much CPU:

| Request | CPU |
| --- | --- |
| `GET /api/sync`, 1,000 shows, an answer of 168 KB | 4 to 6 ms |
| `GET /api/sync`, 500 shows of 32 KB each, an answer of 16 MB | 125 ms |
| `GET /api/sync`, 1,000 shows of 32 KB each, an answer of 32 MB | 254 ms |
| `PUT /api/sync/<show>`, a body of 32 KB | 1 to 11 ms |

1,000 shows and 32 KB for one show are the most that the routes accept. A read of such a
library is a long run: it passes alone, and Cloudflare stops it when several follow one
another.

**Subrequests.** One run of the Worker can make 50 requests to other sites and 1,000 queries
to the database. The two limits are separate: one run made 50 requests and 1,000 queries. The
51st request and the 1,001st query throw an error in the Worker.

**Database.** D1 on the free plan gives 5 million rows read and 100,000 rows written a day, and
500 MB for one database. [user-data.md](user-data.md#limits) says what each route reads and
writes.

Cloudflare applies the read limit late. The first refusal came 1 h 50 min after the account
passed 5 million rows on the first day of the tests, and 15 to 20 minutes after on the second.
From then until 00:00 UTC, D1 answers a statement with the error `Your account has exceeded
D1's free tier daily row read limit`, and the sync routes answer 500. In that time on the
second day, `GET /api/sync` got a 500 on every request, for a library of one show. A route
that does not use the database still answers.

D1 did not refuse every statement. A `select count(*)` over a test table of 120,000 rows
passed on every request of the second day, and the tests do not show why.

The tests wrote 122,000 rows on the first day, and D1 did not refuse any write because of the
write limit.

## Address

`wrangler deploy` returns `https://onair.<subdomain>.workers.dev`, free and enough to run the
whole app. A domain of your own can wait.
