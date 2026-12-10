import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changed,
  isLevel,
  merge,
  progressOf,
  reconcile,
  takeStored,
} from "../public/js/model/merge.js";

const progress = (fields = {}) => ({
  watched: { 1: [1, 2] },
  markedAt: "2026-11-01T20:00:00.000Z",
  rating: null,
  dropped: false,
  ...fields,
});

const row = (id, updatedAt, fields = {}) => ({
  id,
  ...progress(),
  deleted: false,
  updatedAt,
  ...fields,
});

test("the progress of a show is its four fields, and a show with no mark has an empty set", () => {
  const show = { id: 7, name: "A show", seasons: [], watched: { 2: [3, 1, 3], 1: [] } };

  assert.deepEqual(progressOf(show), {
    watched: { 2: [1, 3] },
    markedAt: null,
    rating: null,
    dropped: false,
  });
  assert.deepEqual(progressOf({ id: 7 }).watched, {});
});

// The Worker takes a time in one form only. A show that this browser read from Postgres, or
// from a backup file, states its time in another form.
test("the time of a mark is stated in the form the Worker takes", () => {
  const at = (markedAt) => progressOf({ id: 7, markedAt }).markedAt;

  assert.equal(at("2026-09-17T18:10:42.123456+00:00"), "2026-09-17T18:10:42.123Z");
  assert.equal(at("2026-09-17T20:10:42+02:00"), "2026-09-17T18:10:42.000Z");
  assert.equal(at("2026-09-17T18:10:42.123Z"), "2026-09-17T18:10:42.123Z");
  assert.equal(at("yesterday"), null);
});

// Another tab of the same browser wrote the storage. `stored` is each show as the storage has
// it: an id and the progress, and nothing that TMDB says.
test("a show that another tab changed keeps what TMDB said and takes the stored progress", () => {
  const show = { id: 7, name: "A show", seasons: [{ number: 1 }], ...progress({ rating: 8 }) };
  const shows = { 7: show };

  takeStored(shows, { 7: { id: 7, name: "", watched: { 1: [1, 2, 3] }, dropped: true } });

  assert.equal(shows[7], show);
  assert.deepEqual(shows[7], {
    id: 7,
    name: "A show",
    seasons: [{ number: 1 }],
    watched: { 1: [1, 2, 3] },
    markedAt: null,
    rating: null,
    dropped: true,
  });
});

test("a show that another tab added is added, and a show that it removed is removed", () => {
  const shows = { 7: { id: 7, name: "A show", ...progress() } };
  const added = { id: 9, name: "", watched: { 2: [1] } };

  takeStored(shows, { 9: added });

  assert.deepEqual(shows, { 9: added });
});

// With no base, nobody knows which side changed what. This is the rule of a browser that joins
// a library and adds its shows to it.
test("with no base, the marks of both sides are kept", () => {
  const mine = progress({ watched: { 1: [1, 2], 2: [1] } });
  const theirs = progress({ watched: { 1: [2, 3], 3: [5] } });

  assert.deepEqual(merge(null, mine, theirs).watched, { 1: [1, 2, 3], 2: [1], 3: [5] });
});

test("with no base, the rating and the dropped flag of the library stand", () => {
  const mine = progress({ rating: 4, dropped: true });
  const theirs = progress({ rating: 9, dropped: false });
  const unrated = progress({ rating: null, dropped: false });

  assert.deepEqual(
    { rating: merge(null, mine, theirs).rating, dropped: merge(null, mine, theirs).dropped },
    { rating: 9, dropped: false },
  );
  assert.equal(merge(null, mine, unrated).rating, null);
});

test("the later of the two times of a mark is kept", () => {
  const early = progress({ markedAt: "2026-11-01T20:00:00.000Z" });
  const late = progress({ markedAt: "2026-11-09T20:00:00.000Z" });
  const never = progress({ markedAt: null });

  assert.equal(merge(null, early, late).markedAt, late.markedAt);
  assert.equal(merge(null, late, early).markedAt, late.markedAt);
  assert.equal(merge(null, never, early).markedAt, early.markedAt);
  assert.equal(merge(null, early, never).markedAt, early.markedAt);
  assert.equal(merge(null, never, never).markedAt, null);
});

// With a base, what this browser changed is what differs from the base, and that change is made
// again on the row of the library.
test("a mark made here is added to the marks the library gained", () => {
  const base = progress({ watched: { 1: [1, 2] } });
  const mine = progress({ watched: { 1: [1, 2, 3] } });
  const theirs = progress({ watched: { 1: [1, 2, 4], 2: [1] } });

  assert.deepEqual(merge(base, mine, theirs).watched, { 1: [1, 2, 3, 4], 2: [1] });
});

test("a mark cleared here stays cleared", () => {
  const base = progress({ watched: { 1: [1, 2, 3] } });
  const mine = progress({ watched: { 1: [1, 3] } });
  const theirs = progress({ watched: { 1: [1, 2, 3, 4] } });

  assert.deepEqual(merge(base, mine, theirs).watched, { 1: [1, 3, 4] });
});

test("a mark the library cleared stays cleared when this browser did not touch it", () => {
  const base = progress({ watched: { 1: [1, 2, 3], 2: [1] } });
  const mine = progress({ watched: { 1: [1, 2, 3], 2: [1, 2] } });
  const theirs = progress({ watched: { 1: [1, 3] } });

  assert.deepEqual(merge(base, mine, theirs).watched, { 1: [1, 3], 2: [2] });
});

test("a rating or a dropped flag changed here is kept, and one left alone takes the library's", () => {
  const base = progress({ rating: 5, dropped: false });

  const rated = merge(base, progress({ rating: 8, dropped: false }), progress({ rating: 6, dropped: true }));
  const untouched = merge(base, progress({ rating: 5, dropped: false }), progress({ rating: 6, dropped: true }));
  const cleared = merge(base, progress({ rating: null, dropped: true }), progress({ rating: 5, dropped: false }));

  assert.deepEqual({ rating: rated.rating, dropped: rated.dropped }, { rating: 8, dropped: true });
  assert.deepEqual({ rating: untouched.rating, dropped: untouched.dropped }, { rating: 6, dropped: true });
  assert.deepEqual({ rating: cleared.rating, dropped: cleared.dropped }, { rating: null, dropped: true });
});

test("a show is level with the library when its row states the same progress", () => {
  const show = { id: 7, name: "A show", ...progress() };

  assert.equal(isLevel(show, row(7, 10)), true);
  assert.equal(isLevel(show, row(7, 10, { rating: 3 })), false);
  assert.equal(isLevel(show, row(7, 10, { watched: { 1: [1] } })), false);
  assert.equal(isLevel(show, row(7, 10, { deleted: true })), false);
  assert.equal(isLevel(show, undefined), false);
});

test("a removed show is level with the library when the library has no row for it, or a tombstone", () => {
  assert.equal(isLevel(undefined, undefined), true);
  assert.equal(isLevel(undefined, row(7, 10, { deleted: true })), true);
  assert.equal(isLevel(undefined, row(7, 10)), false);
});

// A page can close while a write is on its way. The change is then in the storage of the
// browser, and no list states that the library does not have it.
test("a show that differs from the row this browser last saw is a show it changed", () => {
  const shows = {
    1: { id: 1, ...progress() },
    2: { id: 2, ...progress({ watched: { 1: [1, 2, 3] } }) },
    3: { id: 3, ...progress({ rating: 7 }) },
    4: { id: 4, ...progress() },
    5: { id: 5, ...progress() },
  };
  const seen = { 1: row(1, 10), 2: row(2, 10), 3: row(3, 10), 5: row(5, 10, { deleted: true }) };

  assert.deepEqual(changed(shows, seen), ["2", "3", "4", "5"]);
});

test("a show that this browser does not have is not a show it changed", () => {
  assert.deepEqual(changed({}, { 1: row(1, 10) }), []);
});

test("a read takes the rows that are newer than the rows this browser last saw", () => {
  const seen = { 1: row(1, 10), 2: row(2, 10) };
  const rows = [row(1, 10), row(2, 11), row(3, 5)];

  const { apply } = reconcile(["1", "2"], seen, rows, new Set());

  assert.deepEqual(apply, [rows[1], rows[2]]);
});

test("a read does not replace a show that has a write waiting or on its way", () => {
  const seen = { 1: row(1, 10), 2: row(2, 10) };
  const rows = [row(1, 11), row(2, 11), row(3, 11, { deleted: true })];

  const { apply } = reconcile(["1", "2", "3"], seen, rows, new Set(["1", "3"]));

  assert.deepEqual(apply, [rows[1]]);
});

// A write can land between the moment the Worker reads the library and the moment this browser
// has the answer. The answer then states the row as it was before that write.
test("a read does not take a row that is older than the row this browser last saw", () => {
  const seen = { 1: row(1, 12) };

  const { apply } = reconcile(["1"], seen, [row(1, 11)], new Set());

  assert.deepEqual(apply, []);
});

test("a read sends the shows the library has no row for, except one with a write on its way", () => {
  const rows = [row(1, 10), row(4, 10, { deleted: true })];

  const { send } = reconcile(["1", "2", "3", "4"], {}, rows, new Set(["3"]));

  assert.deepEqual(send, ["2"]);
});
