# User data

The watch data is what's seen, the rating of shows, and what's dropped.

## Two modes

**With no sync code.** localStorage stores the watch data. It stays on that device. The export
and import buttons copy it to another device as a JSON file. This is the whole feature set for
a reader who wants nothing stored on a server.

**With a sync code.** The Worker stores a second copy of the watch data in a D1 database, and
every browser that has the same code reads and writes that copy. The set of rows of one code is
a **library**. localStorage stays the copy the page draws from: the app reads it first, so it
paints immediately, and then it reads the library.

There is no account, no email address and no password. The code is the only thing that
identifies a library.

**Importing a file adds to the shelf.** A show the file names takes what the file says about
it; a show the file does not name is left alone; nothing is taken off the shelf. The imported
progress goes up before anything is read back, for the same reason the waiting list does.

## The sync code

The browser makes the code: 125 random bits, written as 25 characters of Crockford base32 and
shown in five groups of five.

```
0123456789ABCDEFGHJKMNPQRSTVWXYZ
```

The alphabet has no I, L, O or U. A typed code is read without regard to case, spaces or
dashes, with O read as 0 and with I and L read as 1.

**Create.** "Create a sync code" makes a code, stores it under `onair.sync`, and sends every
show of this browser to the new library. localStorage is not cleared.

**Join.** A second browser gets the code in one of two ways:

- **A link.** The code is in the fragment: `https://…/#sync=XXXXX-XXXXX-XXXXX-XXXXX-XXXXX`. A
  browser does not send the fragment to a server, so the code is in no log. The page removes
  the fragment from the address with `history.replaceState` as soon as it has read it.
- **Typed** into the sync dialog.

Either way the page reads the library first and asks before it changes anything. A browser
with an empty shelf joins. A browser that already has shows chooses one of two answers:

- **Add them to the library.** A show that only one side has is kept. For a show that both
  sides have, every mark of both sides is kept, the later `markedAt` is kept, and the rating
  and the dropped flag of the library stand. A show this browser has and the library removed
  is written again.
- **Replace them.** The shows of this browser are discarded, and the shelf becomes the library.

**Stop syncing.** The browser forgets the code. The shows stay in the browser, and the rows
stay in the library.

**The code is the whole permission.** Anyone who has the code reads and writes the library. A
reader who loses the code on every device cannot reach the library again, and nobody can
recover it for them: the database stores only a hash of the code.

## The schema

One row per show per library, not one document per library. Two devices that mark two different
shows write two different rows, and no merge code runs at all.

```sql
create table progress (
  library    text    not null,              -- SHA-256 of the sync code, in hex
  show_id    integer not null,              -- TMDB id
  watched    text    not null default '{}', -- JSON, season against episode numbers
  marked_at  text,
  rating     integer,
  dropped    integer not null default 0,
  deleted    integer not null default 0,
  updated_at integer not null,              -- milliseconds, the clock of the Worker
  primary key (library, show_id)
) without rowid;
```

`migrations/0001_progress.sql` is the schema.

`library` is the SHA-256 of the code and never the code. A copy of the table opens no library.

`watched` states which episodes are watched: season number against the list of episode numbers
in it. A reader can watch episodes in any order and can leave a gap behind them, so the answer
is a set and not a position. The Worker stores each episode once and in order, and leaves out a
season with no episode. A show with no mark has an empty object.

`marked_at` is when the reader last marked an episode of that show as watched, as the device
states it. A write states the time in any form of ISO 8601 that has an offset, and the Worker
stores it in the form `Date.prototype.toISOString` writes, so two stored times are in order as
text. It follows marks and not clears, and it is null for a show with no mark. **Nothing
reads this column yet.** It is stored so that a later feature can order shows by how recently
they were watched, which no other column answers.

`deleted` is the tombstone. A removed show keeps its row, because without the row a device that
has not heard of the removal writes the show back.

`updated_at` is set by the Worker on every write. A client never sets it: one clock decides the
order, so a device with a wrong clock cannot win.

`show_id` is the TMDB id, because that is what the client asks for.

## The routes

| | |
| --- | --- |
| `GET /api/sync` | Every row of the library, tombstones included |
| `PUT /api/sync/<show>` | One row, written only when the caller has seen the row as it is |

The code is sent as `Authorization: Bearer <code>` and never in an address. The Worker hashes
it and uses the hash in the `where` clause of every statement. No field of a request names a
library, so a request reaches the rows of its own code and no others.

A request with no valid code gets `401`. A code that no browser has written to is an empty
library, not an error: the Worker cannot tell a mistyped code from a new one.

Anyone can make a library, so one library is limited to 1,000 rows and one body to 32 KB.

Every answer says `Cache-Control: no-store`. Workers Cache does not store an answer to a
request that has an `Authorization` header, and the service worker stores no answer that says
`no-store`.

## Merge rules

Conflicts only happen when two devices write the same show.

**A write states the row it last saw.** The body of a `PUT` contains `base`, the `updated_at`
of the row as the browser last read it, or null when it has seen no row. The Worker writes the
row only when `base` is the `updated_at` the row has. Otherwise it answers `409` with the row
as it is.

**A refused write is merged and sent again.** The browser keeps each row as the Worker last
answered it, under `onair.sync`. On a `409` it has three versions of the show: that row, the
show on the shelf, and the row the Worker sent back. What differs between the first two is
what this browser changed, and that change is made again on the third: an episode marked or
cleared here keeps that state, a rating or a dropped flag set here is kept, and everything
else is as the library has it. The browser then sends the result, up to three times.

**A removal wins over a change** to a show that this browser knew as part of the library. A
show that this browser added while the library had a tombstone for it is written again.

**A read does not replace an unsent change.** A read applies a row only when the row is newer
than the row this browser last saw, and only when the show has no write waiting or on its way.

**There is no realtime channel.** A browser reads the library when the page opens, when the
tab becomes visible, and when the network returns. Two browsers that are both open can show two
different states until one of them is looked at again. The `base` rule is what makes that
safe: a tab that was left open for a week cannot write its old set over a newer row.

**Two tabs of one browser have the same shows.** Each tab writes all of its shows to
localStorage on every change. The browser reports that write to every other tab with a
`storage` event, and the other tab takes the stored shows, the stored code and the stored rows
in place of its own. This applies with and without a sync code.

**A write that does not reach the Worker is sent again.** The client writes to localStorage
first and to the library second, and records the show when the second half fails.
[offline.md](offline.md) has the rules and the order they run in.

## Limits

D1 on the free plan allows 100,000 rows written and 5 million rows read a day. A write reads
one row and writes one row. The first write of a show also counts the rows of its library. A
read of a library reads every row of that library, tombstones included.

**Nothing removes a library.** A library that no browser uses keeps its rows. The table has no
column that says when a library was last read, so an unused library cannot be found yet.
