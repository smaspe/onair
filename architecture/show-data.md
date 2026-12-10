# Show data

Everything about a show — its name, its seasons, its episodes and their air dates — comes
from TMDB. One fact comes from TVmaze: which specials of a show are significant. None of it is
stored. Only the watch progress is.

## Why a proxy

The TMDB key must stay secret, and a static page cannot hold a secret. The Worker holds it
instead, and caches the responses in one place for every user.

## Why it does not authenticate

A reader with no sync code needs show data as much as a reader who has one, so a token check
would break the mode the app promises. The endpoint is public. These limits keep it from becoming a
general purpose TMDB mirror:

- **A fixed list of endpoints.** `/tv/{id}`, `/tv/{id}/season/{n}`, `/search/tv`,
  `/tv/{id}/recommendations`, `/genre/tv/list`, `/tv/{id}/external_ids` and
  `/tv/{id}/images`. Nothing else is forwarded.
- **Validated input.** Numeric ids, season numbers in range, a length cap on the query.
- **Whole responses.** The body is forwarded as it arrives; `js/tmdb.js` already shapes it,
  and doing that twice would put the same knowledge in two places. Trimming to the fields the
  client reads would shrink the cache, and is worth doing only if payload size becomes a
  problem.
- **No CORS header.** The Worker does not set one, so a browser does not let the JavaScript of
  another site read an answer. This does not stop a script outside a browser, and it is not
  meant to.
- **Rate limits by IP**, once the Worker runs on a zone. Those rules run before the Worker,
  so they protect the request count as well.

The response body never contains the key. Abuse costs quota and standing with TMDB. It does
not leak a credential.

**Posters bypass the Worker.** `image.tmdb.org` needs no key and serves the bulk of the bytes,
so the client links to it directly.

**Posters in the original language.** The Worker asks TMDB in English, so the poster of a
show is the English one. For a show made in another language, the app also asks
`/tv/{id}/images?include_image_language=<language>` and shows the best rated poster in that
language, unless the reader asks for English titles. A search result and a suggestion keep the
English poster.

**TVmaze bypasses the Worker.** `api.tvmaze.com` needs no key and answers any origin, so the
browser asks it directly. TVmaze then counts the calls of each reader against the address of
that reader, and not the calls of every reader against the addresses of the Worker.

## Specials and extras

TMDB lists every special of a show under season 0: a Christmas episode, a blooper reel and a
one-minute clip are all entries of the same kind, and no field tells them apart. TVmaze gives
each special a `type`, `significant_special` or `insignificant_special`. Its API reference
does not describe the two values. The data does: for Ghosts, the four Christmas episodes are
significant and the Comic Relief sketch is not.

A significant special counts as an episode left to watch, so the shelf needs the answer for
every tracked show. The library asks TVmaze after each show is on the shelf:

1. `/tv/{id}/external_ids` gives the IMDb id of the show.
2. TVmaze `/lookup/shows?imdb=…` gives the TVmaze show.
3. TVmaze `/shows/{id}/episodes?specials=1` gives its episodes, each with a `type`.

The two databases number specials differently, so a TVmaze special is matched to a TMDB one by
air date. When TMDB lists several specials on that date, the one with the same title is the
match. A special with no match is an extra. The sheet lists the extras of a season only when
the reader asks for them, and an extra counts nowhere.

TVmaze allows 20 calls every 10 seconds from one address. A show costs two. TVmaze answers
with `cache-control: public, max-age=3600`, and the service worker keeps the answers with the
TMDB ones, so a library asks for all of its shows at once only when no copy is held. The shelf
does not wait for any of them.

A call that TVmaze refuses with a 429 is made again, up to five times, after a wait that
doubles each time and is partly random. A show whose calls all fail keeps the answer it has,
and the next load asks again. When TVmaze does not know the show, every special is listed and
none is counted.

## TTLs

The Worker decides how long each answer lives, through the `Cache-Control` it returns:

- An **ended** show never changes. Days.
- A **running** show has air dates that move. Hours.
- No `stale-while-revalidate`. The browser cache and the Cloudflare cache both read the
  header, and each would answer with its expired copy and ask for a new one afterwards. A
  reader who comes once a day would get the air dates of an earlier day from each of them. The
  first request after the TTL waits for TMDB.

The service worker is the one tier that answers with an old copy, and it tells the page when
the network then gave another answer. [offline.md](offline.md) says how.

TMDB's terms cap any cache at six months.

## Licensing

TMDB is free for non-commercial use with attribution. A commercial licence starts at $149 a
month **from the first pound of revenue**, and their terms count advertising and affiliate
links as commercial. There is no small-revenue tier.

That is a decision for the day the app takes money. TheTVDB is free below $50,000 of annual
revenue and $1,000 a year above it; TVmaze publishes its data under CC BY-SA, which permits
commercial use with attribution and cannot be withdrawn the way a permission can.

The TVmaze data that the app reads today is under CC BY-SA 4.0, and the credit is in the
README.

The proxy is the seam that makes a change of provider a small job. What is not small is the
show id: it is the key of every stored row, and a row stores no other id. A change of provider
has to map every row — see [user data](user-data.md).

## JustWatch

TMDB's watch provider data comes from JustWatch, and attribution is mandatory whatever you do
with it: *"In order to use this data you must attribute the source of the data as JustWatch."*
Non-compliance means revoked API access. The response carries a `link` to the JustWatch page,
which is both the simplest presentation and the attribution.
