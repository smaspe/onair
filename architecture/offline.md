# Offline

How the app reads and writes when it cannot reach the network. This is the current state, not
a plan.

## Why it needs saying at all

Only the watch progress is stored: which episodes you watched, what you made of the show, and
whether you dropped it. Everything else — the title, the seasons, the air dates, the artwork —
is asked of TMDB on every load and thrown away.

That keeps the storage small and the backup file honest, but it has one consequence: **a
browser with no network knows a list of numbers.** Not a shelf with missing pictures. Sixty-odd
ids, no titles, nothing to draw.

So offline needs two separate things, and they fail in different directions:

| | Problem | Answer |
| --- | --- | --- |
| Reading | TMDB cannot be asked what a show is | the service worker keeps the answers |
| Writing | the library cannot be told what changed | the browser records which shows have an unsent change |

## What is stored, and where

```mermaid
flowchart TB
  subgraph browser["The browser"]
    subgraph ls["localStorage"]
      watched["onair.watched<br/>the set, the rating, the dropped flag"]
      waiting["onair.waiting<br/>ids with an unsent change"]
      sync["onair.sync<br/>the sync code, and each row as the Worker last answered it"]
      theme["onair.theme"]
    end
    subgraph cs["Cache Storage, filled by the service worker"]
      shell["onair-shell<br/>page, styles, modules, font"]
      data["onair-data<br/>TMDB and TVmaze answers"]
      art["onair-art<br/>posters and backdrops"]
    end
    memory["The shelf in memory<br/>full records, rebuilt every load"]
  end

  watched --> memory
  data --> memory
  memory --> watched
  memory --> waiting
  memory --> sync
```

`localStorage` is the truth about the reader. Cache Storage is a copy of what TMDB and the
Worker said, and can be deleted at any time with no loss.

The last two keys exist only in a browser that has a sync code. [user-data.md](user-data.md)
says what a sync code and a library are.

## Reading

The service worker answers every request the page makes. Three caches, and one rule each.

```mermaid
flowchart LR
  req["A request"] --> nav{"What is it?"}
  nav -->|"the page"| shell["onair-shell"]
  nav -->|"a file the page needs"| shell
  nav -->|"/api/... and api.tvmaze.com"| data["onair-data"]
  nav -->|"/api/search/..."| net["Network only"]
  nav -->|"a poster"| art["onair-art"]
  nav -->|"/api/sync"| net

  shell --> keep["Answer from the copy held"]
  data --> swr["Answer from the copy held,<br/>fetch a newer one and tell the page"]
  art --> keep
```

**The page itself is answered from the cache, not from the network first.** Asking the network
first makes opening the app wait for a request to time out at exactly the moment the cache
exists for.

The whole shell is read again as one set, or not at all, so a load draws one deploy and never a
mix of two.

The cost is one stale load after a deploy. A page asks the worker to check when it opens, and
again whenever the reader comes back to the tab. The worker reads the whole shell again and
compares the `ETag` of every file against the tags it held. When any of them differ the files
are already in the cache, and only then does it message the pages, so the reload a page offers
serves the new deploy. The page never changes while someone reads it.

Cloudflare serves an `ETag` that is a hash of the file, so this needs no version number and no
build step to write one. It also means an unchanged file keeps its tag across a deploy, which is
why every file is asked about rather than one of them: a deploy that changes a single file is
invisible to any other file's tag. Reading the shell again costs a conditional request per file,
so the worker does it at most once a minute however often the pages ask.

An answer about a show is drawn from the copy held, so the shelf appears at once and with no
network. The worker asks the network at the same time. When the answer differs from the copy
it held, the worker stores it and then messages every page with the address. A page reads the
show of that address again, and this second read is answered from the new copy. So a load
shows the air dates the network gave during that load, shortly after the shelf appears.

A search is not cached. It is typed once and the answer is never wanted again.

The rows of a library are not cached. Every answer of `/api/sync` says `no-store`, and the
worker stores no answer that says so: the rows belong to one sync code and change with every
write. The copy a browser needs with no network is the shelf in `localStorage`.

Posters are answered from the copy held and fetched only once, because a TMDB image address
names a size and a file that do not change.

## Writing

A change is written to `localStorage` first and sent to the library second. When the second
half fails, the show id is added to `onair.waiting`, against the word for the write it still
needs:

```json
{ "136315": "push", "1408": "gone" }
```

`push` means the row has to be written. `gone` means the row has to be marked deleted. Nothing
else can be waiting.

```mermaid
sequenceDiagram
  participant U as Reader
  participant L as library
  participant S as localStorage
  participant T as Worker

  U->>L: mark episode 11 watched
  L->>S: onair.watched, episode 11
  L->>T: PUT /api/sync/136315
  T--xL: no connection
  L->>S: onair.waiting, show 136315 needs a push
  Note over U: the masthead reads 1 waiting

  U->>L: mark episode 12 watched
  L->>S: onair.watched, episode 12
  L->>T: PUT /api/sync/136315
  T--xL: no connection
  L->>S: onair.waiting, show 136315 needs a push
  Note over S: still one entry, not two

  Note over L: the connection returns
  L->>T: PUT /api/sync/136315, episodes 11 and 12
  T-->>L: taken
  L->>S: onair.waiting is empty
  Note over U: the masthead reads Synced
```

### The list stores ids, not changes

This is the part worth being deliberate about. `onair.waiting` records **which** shows need a
write, never **what** the write is.

The shelf already stores what to send. A show in the list is read from the shelf at the moment
it is sent, so:

- Three marks made offline cost one write, not three.
- A change cannot go stale against the shelf, because it is read from the shelf at send time.
- Nothing has to be reconciled: there is one value per show, and it is the one on screen.

A removed show is the one exception. It is no longer on the shelf to read, so `gone` is the
whole of what there is to remember about it.

### Why a separate key and not a field on the show

`onair.watched` is filtered to a fixed set of fields on every write, and those same fields are
what the backup file contains and what a row of the library contains. One more for "not sent
yet" would follow the show into the export and into the library, where it means nothing:
whether *this* browser managed to reach the library is a fact about the browser, not about the
show.

Keeping it in `onair.waiting` also means a reader with no sync code never writes the key at
all.

### The order matters

The browser reads the library when the page opens, when the tab becomes visible, and when the
browser fires `online`. Every read **sends the list first**:

```mermaid
sequenceDiagram
  participant L as library
  participant T as Worker

  Note over L: the page opens, the tab becomes visible, or the network returns
  L->>T: send every show in onair.waiting
  L->>T: send every show that differs from the row last seen
  L->>T: read every row
  T-->>L: rows
  L->>L: take each row that is newer than the row last seen
  L->>T: send every show the library has no row for
```

The unsent changes go first, so the rows that come back already contain them. A show whose
write fails again stays in the list, and the read leaves that show alone: its row is older
than the change this browser made.

A page that closes while a write is on its way adds nothing to the list: the write did not
fail, it did not end. The change is in `onair.watched`, so the browser compares each show with
its row in `onair.sync` and sends each show that differs. A removed show has nothing to
compare, so a removal that did not end is not sent again.

The last step is for a show that is on the shelf and not in the library. The browser that
makes a sync code sends every show it has in the same way.

## What this does not do

**It does not keep a history.** One entry per show, and that entry is one word. If a show is
marked five times offline, the library learns the fifth value and never learns that the first
four happened. For watch progress that is the right answer — the question is "where am I", not
"how did I get here" — but it does mean the app cannot answer "when did I watch this".

**It does not order the changes of two devices by the time they were made.** A change that is
sent late is not written over a newer row: the Worker refuses it, and the browser makes the
change again on the row the library has. [user-data.md](user-data.md) has the rules. When two
devices change the rating or the dropped flag of the same show, the device that sends last
wins.

**It does not survive a cleared browser.** `localStorage` is the only copy of an unsent change.

**With no sync code, nothing waits.** There is no library to be behind, so no write is
attempted and the count stays at zero.
