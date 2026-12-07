# Architecture

Start here.

ONAIR is a static page with one service behind it:

- **The client** renders everything and stores the watch data.
- **A Cloudflare Worker** serves the page, reads TMDB on its behalf, and stores the watch data
  of the browsers that have a sync code in a D1 database. The browser reads TVmaze itself.

```mermaid
flowchart LR
  browser["Browser<br/>static page"]
  worker["Cloudflare Worker<br/>the page, the TMDB proxy, the sync routes"]
  sw["Service worker<br/>page, answers, artwork"]
  d1[("D1<br/>one row per show per library")]
  tmdb["TMDB API"]
  tvmaze["TVmaze API"]
  images["image.tmdb.org"]

  browser --> sw
  sw -->|"the page itself"| worker
  sw -->|"show data"| worker
  worker -->|"on a cache miss"| tmdb
  sw -->|"which specials are significant"| tvmaze
  browser -->|"watch data (with a sync code only)"| worker
  worker --> d1
  sw -->|"posters"| images
```

## What is kept where

**Only the watch progress is stored** — which episodes you watched, what you made of the show,
and whether you dropped it. Everything else about a show is asked of TMDB on every load. That
one decision explains most of the system:

- `localStorage` stores a list of episode numbers per show, not a library.
- A backup file is small, and contains nothing TMDB can say again.
- The D1 table is one narrow row per show, so two devices that mark two different shows never
  conflict.
- A browser with no network would know a list of ids and nothing else, which is why the
  service worker keeps the TMDB answers as well as the page.

A sync code is additive. The browser that makes a code sends the shows it already has to the
new library, and clears nothing.

## The documents

| | |
| --- | --- |
| [hosting.md](hosting.md) | One Worker for the page and the API, the database, and the caching tiers |
| [show-data.md](show-data.md) | TMDB, TVmaze, the proxy, the abuse limits, the licences |
| [user-data.md](user-data.md) | With and without a sync code, the schema, the merge rules |
| [offline.md](offline.md) | Reading with no network, and writes that have not been sent |
| [episode-order.md](episode-order.md) | A note: the order of a series depends on who showed it |
| [recommendations.md](recommendations.md) | How a suggestion is scored, and how it says why |
| [roadmap.md](roadmap.md) | What was built, in what order, and what is left |

`cloudflare.md` sits at the root of the project rather than here. It is a runbook — the
account, the commands, the keys — and it is kept out of the repository.
