// How a show in this browser and its row in the library are brought together.

const seasonsOf = (...sets) => [...new Set(sets.flatMap((set) => Object.keys(set)))];

// Each episode once and in order, and no season without an episode. Two sets that state the
// same marks are then the same text.
const marksOf = (watched = {}) =>
  Object.fromEntries(
    Object.entries(watched)
      .map(([season, episodes]) => [season, [...new Set(episodes)].sort((a, b) => a - b)])
      .filter(([, episodes]) => episodes.length),
  );

// A time in the form `Date.prototype.toISOString` writes, which is the one form the Worker
// takes. A show can state its time in another form: a backup file states it as any text. Text
// that is not a time states no time.
const timeOf = (text) => {
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

// What a show or a row states about the reader. This is what a write sends.
export const progressOf = (show) => ({
  watched: marksOf(show.watched),
  markedAt: timeOf(show.markedAt),
  rating: show.rating ?? null,
  dropped: Boolean(show.dropped),
});

// The shows of this tab after another tab of the same browser wrote the storage. `stored` is
// each show as the storage has it. A show that both have keeps what TMDB said about it and
// takes the stored progress. A show that is not stored is removed, and a show that only the
// storage has is added.
export const takeStored = (shows, stored) => {
  for (const id of Object.keys(shows)) if (!stored[id]) delete shows[id];
  for (const [id, kept] of Object.entries(stored)) {
    if (shows[id]) Object.assign(shows[id], progressOf(kept));
    else shows[id] = kept;
  }
};

const later = (one, other) => {
  if (!one || !other) return one ?? other ?? null;
  return Date.parse(other) > Date.parse(one) ? other : one;
};

// The progress of a show that changed on two sides. `mine` is the show in this browser,
// `theirs` is its row in the library, and `base` is the row this browser last saw.
//
// What this browser changed is what differs from the base. That change is made again on the
// row of the library: an episode marked or cleared here keeps that state, a rating or a dropped
// flag set here is kept, and everything else is as the library has it.
//
// With no base, nobody knows which side changed what. Every mark of both sides is kept, and the
// rating and the dropped flag of the library stand.
export const merge = (base, mine, theirs) => {
  const was = base?.watched ?? {};
  const watched = {};
  for (const season of seasonsOf(was, mine.watched, theirs.watched)) {
    const [before, here, there] = [was, mine.watched, theirs.watched].map(
      (set) => set[season] ?? [],
    );
    watched[season] = [...before, ...here, ...there].filter((episode) =>
      here.includes(episode) === before.includes(episode)
        ? there.includes(episode)
        : here.includes(episode),
    );
  }

  const kept = (field) =>
    base && mine[field] !== base[field] ? mine[field] : theirs[field];

  return {
    watched: marksOf(watched),
    markedAt: later(mine.markedAt, theirs.markedAt),
    rating: kept("rating"),
    dropped: kept("dropped"),
  };
};

// Whether the library has the show as this browser has it, so that there is nothing to send.
// A show that this browser removed is level with a tombstone, and with no row at all.
export const isLevel = (show, row) => {
  if (!show) return !row || row.deleted;
  if (!row || row.deleted) return false;
  return JSON.stringify(progressOf(show)) === JSON.stringify(progressOf(row));
};

// The shows of this browser that the library does not have as they are. `seen` is each row as
// this browser last saw it, so a show that differs from its row was changed here, and the
// change did not reach the library.
//
// A row with no show is not listed. A show that was removed here and a storage that lost its
// shows give the same state, and the second must not remove the rows of the library.
export const changed = (shows, seen) =>
  Object.keys(shows).filter((id) => !isLevel(shows[id], seen[id]));

// What a read of the library changes. `ids` are the shows of this browser, `seen` is each row
// as this browser last saw it, and `busy` are the shows with a write waiting or on its way.
//
// A row is taken when it is newer than the row this browser last saw. The row of a busy show is
// left: it is older than the change this browser made, and the write brings the two together
// when the Worker answers it.
//
// A show the library has no row for is sent.
export const reconcile = (ids, seen, rows, busy) => {
  const known = new Set(rows.map((row) => String(row.id)));
  return {
    apply: rows.filter(
      (row) =>
        !busy.has(String(row.id)) && row.updatedAt > (seen[row.id]?.updatedAt ?? -1),
    ),
    send: ids.filter((id) => !busy.has(id) && !known.has(id)),
  };
};
