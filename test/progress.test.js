import assert from "node:assert/strict";
import { test } from "node:test";
import {
  episodesBehind,
  missingUpTo,
  nextUnwatched,
  specialsBehind,
  upTo,
} from "../public/js/model/progress.js";

// A date that is before the day of any run, and a date that is after it.
const AIRED = "2000-01-01";
const NOT_AIRED = "2999-01-01";

const seasons = (...counts) =>
  counts.map((episodeCount, at) => ({ number: at + 1, episodeCount }));

test("the episodes left are the aired episodes with no mark, in any order", () => {
  const show = {
    seasons: seasons(10, 10),
    last: { season: 2, episode: 4 },
    watched: { 1: [5, 1, 3, 2], 2: [4] },
  };

  assert.equal(episodesBehind(show), 6 + 3);
});

test("a mark on an episode that has not aired does not count as an episode watched", () => {
  const show = {
    seasons: seasons(3, 5),
    last: { season: 1, episode: 3 },
    watched: { 1: [1, 3], 2: [1] },
  };

  assert.equal(episodesBehind(show), 1);
});

test("a show with no aired episode has no episode left", () => {
  assert.equal(episodesBehind({ seasons: seasons(8), last: null }), 0);
});

test("a special is left to watch when TVmaze calls it significant, it has aired and it has no mark", () => {
  const show = {
    seasons: seasons(2),
    last: { season: 1, episode: 2 },
    watched: { 1: [1, 2], 0: [4] },
    specials: [
      { episode: 1, airDate: AIRED },
      { episode: 2, airDate: AIRED },
      { episode: 3, airDate: NOT_AIRED },
      { episode: 4, airDate: AIRED },
    ],
    significant: [1, 3, 4],
  };

  assert.deepEqual(specialsBehind(show), [{ episode: 1, airDate: AIRED }]);
  assert.equal(episodesBehind(show), 1);
});

test("the next episode is the first episode with no mark, and a gap comes first", () => {
  const show = { seasons: seasons(3, 3), watched: { 1: [1, 3], 2: [1] } };

  assert.deepEqual(nextUnwatched(show), { season: 1, episode: 2 });
});

test("a show with a mark on each episode has no next episode", () => {
  const show = { seasons: seasons(2, 1), watched: { 1: [1, 2], 2: [1] } };

  assert.equal(nextUnwatched(show), null);
});

test("the episodes up to an episode are each season before it and its own season up to it", () => {
  const show = { seasons: seasons(3, 3, 2) };

  assert.deepEqual(upTo(show, 2, 2), { 1: [1, 2, 3], 2: [1, 2] });
});

test("the episodes missing up to an episode are the ones with no mark", () => {
  const show = { seasons: seasons(3, 3, 2), watched: { 1: [1, 3], 3: [1] } };

  assert.equal(missingUpTo(show, 2, 2), 1 + 2);
});
