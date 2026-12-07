import assert from "node:assert/strict";
import { test } from "node:test";
import { rank, weightOf } from "../public/js/model/recommend.js";

// The values come from `architecture/recommendations.md`.

const started = (rating) => ({ watched: { 1: [1] }, rating });

// A show of the library that suggests each of the given shows.
const vote = (name, weight, ...suggestions) => ({ name, weight, suggestions });

const NOBODY = new Set();

// 7.3 is the average, so a suggestion with this rating adds nothing to its score.
const average = (id, name) => ({ id, name, vote: 7.3, votes: 1000 });

test("the vote of a show is its rating less 5", () => {
  assert.equal(weightOf(started(10)), 5);
  assert.equal(weightOf(started(8)), 3);
  assert.equal(weightOf(started(6)), 1);
  assert.equal(weightOf(started(5)), 0);
  assert.equal(weightOf(started(3)), -2);
  assert.equal(weightOf(started(1)), -4);
});

test("a show that is started and not rated votes as a 7", () => {
  assert.equal(weightOf(started(null)), 2);
  assert.equal(weightOf({ watched: { 1: [1] } }), 2);
});

test("a show with no mark does not vote", () => {
  assert.equal(weightOf({ watched: {}, rating: 10 }), 0);
});

test("a suggestion that three shows rated 10 make scores 10", () => {
  const suggestion = average(1, "Suggested");
  const [ranked] = rank(
    [vote("A", 5, suggestion), vote("B", 5, suggestion), vote("C", 5, suggestion)],
    NOBODY,
  );

  assert.equal(ranked.score, 10);
});

test("a fourth show that agrees adds nothing", () => {
  const suggestion = average(1, "Suggested");
  const [ranked] = rank(
    [
      vote("A", 5, suggestion),
      vote("B", 5, suggestion),
      vote("C", 5, suggestion),
      vote("D", 5, suggestion),
    ],
    NOBODY,
  );

  assert.equal(ranked.score, 10);
});

test("the three largest votes are the votes that count", () => {
  const suggestion = average(1, "Suggested");
  const [ranked] = rank(
    [
      vote("A", 1, suggestion),
      vote("B", 5, suggestion),
      vote("C", 3, suggestion),
      vote("D", 4, suggestion),
    ],
    NOBODY,
  );

  assert.equal(ranked.score, ((50 * (5 + 4 + 3)) / 750) * 10);
});

test("each show that argues against a suggestion counts", () => {
  const suggestion = average(1, "Suggested");
  const [ranked] = rank(
    [
      vote("A", 5, suggestion),
      vote("B", 5, suggestion),
      vote("C", 5, suggestion),
      vote("D", -2, suggestion),
      vote("E", -4, suggestion),
    ],
    NOBODY,
  );

  assert.equal(ranked.score, ((50 * (15 - 2 - 4)) / 750) * 10);
});

// With a vote of 0 from the library, the score is the community term alone: the settled
// rating less 73, in tenths of a point.
test("a rating from few people is moved towards 7.3, and a rating from many people is not", () => {
  const few = { id: 1, name: "Few", vote: 5.9, votes: 26 };
  const many = { id: 2, name: "Many", vote: 5.9, votes: 2000 };
  const ranked = rank([vote("A", 0, few, many)], NOBODY);

  assert.equal(ranked[0].name, "Few");
  assert.equal(ranked[0].score, ((68 - 73) / 750) * 10);
  assert.equal(ranked[1].score, ((59 - 73) / 750) * 10);
});

test("a suggestion with no rating scores as the average", () => {
  const [ranked] = rank([vote("A", 0, { id: 1, name: "Unrated", vote: 0, votes: 0 })], NOBODY);

  assert.equal(ranked.score, 0);
});

test("the rating of everyone else does not cross one point of the rating of the library", () => {
  const acclaimed = { id: 1, name: "Acclaimed", vote: 9.0, votes: 5000 };
  const poor = { id: 2, name: "Poor", vote: 5.0, votes: 5000 };
  const ranked = rank([vote("A", 2, acclaimed), vote("B", 3, poor)], NOBODY);

  assert.deepEqual(
    ranked.map((suggestion) => suggestion.name),
    ["Poor", "Acclaimed"],
  );
});

test("suggestions with the same score are in the order of their names", () => {
  const ranked = rank(
    [vote("A", 3, average(2, "Beta"), average(1, "Alpha"))],
    NOBODY,
  );

  assert.deepEqual(
    ranked.map((suggestion) => suggestion.name),
    ["Alpha", "Beta"],
  );
});

test("a show that the library excludes is not suggested", () => {
  const ranked = rank(
    [vote("A", 3, average(1, "Tracked"), average(2, "Suggested"))],
    new Set(["1"]),
  );

  assert.deepEqual(
    ranked.map((suggestion) => suggestion.name),
    ["Suggested"],
  );
});

test("a suggestion lists first the show that the shelf has named least", () => {
  const ranked = rank(
    [
      vote("Loud", 5, average(1, "Alpha"), average(2, "Beta")),
      vote("Quiet", 3, average(1, "Alpha"), average(2, "Beta")),
    ],
    NOBODY,
  );

  assert.deepEqual(ranked[0].from, ["Loud", "Quiet"]);
  assert.deepEqual(ranked[1].from, ["Quiet", "Loud"]);
});
