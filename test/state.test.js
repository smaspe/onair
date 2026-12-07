import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STATES,
  daysSince,
  englishTitleOf,
  groupsOf,
  stateOf,
  titleOf,
} from "../public/js/model/state.js";

// The day that is a count of days before the day of the run, written the way an air date is.
const pad = (number) => String(number).padStart(2, "0");
const daysAgo = (count) => {
  const day = new Date();
  day.setDate(day.getDate() - count);
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
};

// A show of one season of two episodes, both aired.
const show = (fields = {}) => ({
  seasons: [{ number: 1, episodeCount: 2 }],
  last: { season: 1, episode: 2, airDate: "2000-01-01" },
  watched: {},
  tvStatus: "Returning Series",
  ...fields,
});

const ALL = { 1: [1, 2] };
const NEXT = [{ season: 2, episode: 1, airDate: "2999-01-01" }];

test("a show with an episode left is available when it has a mark, and on the watch list when it has none", () => {
  assert.equal(stateOf(show({ watched: { 1: [1] } })), "available");
  assert.equal(stateOf(show()), "unstarted");
});

test("a show with no episode left and a date for the next one is coming up", () => {
  assert.equal(stateOf(show({ watched: ALL, upcoming: NEXT })), "comingUp");
});

test("a show whose first episode has not aired is coming up", () => {
  assert.equal(stateOf(show({ last: null, upcoming: NEXT })), "comingUp");
});

test("a show with no episode left and no date is caught up while it runs, and finished when it is over", () => {
  assert.equal(stateOf(show({ watched: ALL })), "caughtUp");
  assert.equal(stateOf(show({ watched: ALL, tvStatus: "Ended" })), "finished");
  assert.equal(stateOf(show({ watched: ALL, tvStatus: "Canceled" })), "finished");
});

test("a dropped show is dropped, with or without an episode left", () => {
  assert.equal(stateOf(show({ dropped: true })), "dropped");
  assert.equal(stateOf(show({ dropped: true, watched: ALL })), "dropped");
});

test("the title of a show is its original name, and its name when it has no original name", () => {
  assert.equal(titleOf({ originalName: "La casa de papel", name: "Money Heist" }), "La casa de papel");
  assert.equal(titleOf({ name: "Money Heist" }), "Money Heist");
  assert.equal(titleOf({}), "");
});

test("the English title of a show is its name, and its original name when it has no name", () => {
  assert.equal(englishTitleOf({ originalName: "La casa de papel", name: "Money Heist" }), "Money Heist");
  assert.equal(englishTitleOf({ originalName: "La casa de papel" }), "La casa de papel");
  assert.equal(englishTitleOf({}), "");
});

test("the days since the last episode are counted for one week, and not after it", () => {
  const since = (airDate) => daysSince({ last: { airDate } });

  assert.equal(since(daysAgo(0)), 0);
  assert.equal(since(daysAgo(1)), 1);
  assert.equal(since(daysAgo(7)), 7);
  assert.equal(since(daysAgo(8)), null);
  assert.equal(since(daysAgo(-1)), null);
  assert.equal(daysSince({}), null);
});

test("each state has a list, and a state with no show has an empty list", () => {
  const groups = groupsOf({ 1: show({ id: 1, dropped: true }) });

  assert.deepEqual(Object.keys(groups), STATES.map((state) => state.key));
  assert.deepEqual(groups.dropped.map((one) => one.id), [1]);
  assert.deepEqual(groups.available, []);
});

const titles = (list) => list.map(titleOf);

// "Las" is an article in Spanish and this title is in English. Danish is not a language of
// the list, so "Den" stays.
test("a list is in the order of the titles without the leading article of their language", () => {
  const named = (originalName, originalLanguage) => show({ originalName, originalLanguage });
  const groups = groupsOf({
    1: named("Les Revenants", "fr"),
    2: named("The Americans", "en"),
    3: named("Las Vegas", "en"),
    4: named("Den som dræber", "da"),
    5: named("Das Boot", "de"),
    6: named("L'Effondrement", "fr"),
  });

  assert.deepEqual(titles(groups.unstarted), [
    "The Americans",
    "Das Boot",
    "Den som dræber",
    "L'Effondrement",
    "Las Vegas",
    "Les Revenants",
  ]);
});

// "Les Revenants" has the English title "The Returned", and English drops "The". "Le Bureau des
// légendes" has no English title here, so French drops "Le".
test("a list of English titles is in the order of the titles without the leading article of their language", () => {
  const named = (originalName, name, originalLanguage) =>
    show({ originalName, name, originalLanguage });
  const groups = groupsOf(
    {
      1: named("Les Revenants", "The Returned", "fr"),
      2: named("Le Bureau des légendes", "Le Bureau des légendes", "fr"),
      3: named("오징어 게임", "Squid Game", "ko"),
      4: named("Kaos", "Kaos", "en"),
    },
    englishTitleOf,
  );

  assert.deepEqual(groups.unstarted.map(englishTitleOf), [
    "Le Bureau des légendes",
    "Kaos",
    "The Returned",
    "Squid Game",
  ]);
});

test("a show with an episode in the last week comes first, the newest at the top", () => {
  const aired = (originalName, count) =>
    show({ originalName, last: { season: 1, episode: 2, airDate: daysAgo(count) } });
  const groups = groupsOf({
    1: aired("Apple", 30),
    2: aired("Zebra", 2),
    3: aired("Banana", 8),
    4: aired("Yak", 0),
    5: aired("Xenon", 7),
  });

  assert.deepEqual(titles(groups.unstarted), ["Yak", "Zebra", "Xenon", "Apple", "Banana"]);
});
