import assert from "node:assert/strict";
import { test } from "node:test";
import { grouped, newCode, readCode } from "../public/js/model/code.js";
import { sync } from "../worker/sync.js";
import { openDatabase } from "./d1.js";

const CODE = "0123456789ABCDEFGHJKMNPQR";

test("a new code is 25 characters of the alphabet, which has no I, L, O or U", () => {
  for (let made = 0; made < 500; made += 1)
    assert.match(newCode(), /^[0-9A-HJKMNP-TV-Z]{25}$/);
});

test("two new codes are not the same code", () => {
  assert.notEqual(newCode(), newCode());
});

test("a code is shown as five groups of five", () => {
  assert.equal(grouped(CODE), "01234-56789-ABCDE-FGHJK-MNPQR");
});

test("a code is read back from the way it is shown", () => {
  const code = newCode();

  assert.equal(readCode(grouped(code)), code);
  assert.equal(readCode(code), code);
});

test("case, dashes and spaces state nothing", () => {
  assert.equal(readCode("01234-56789-abcde-fghjk-mnpqr"), CODE);
  assert.equal(readCode("  01234 56789 ABCDE FGHJK MNPQR\n"), CODE);
  assert.equal(readCode("0-1-2-3-4-56789ABCDEFGHJKMNPQR"), CODE);
});

test("O is read as 0, and I and L are read as 1", () => {
  assert.equal(readCode("O1234-56789-ABCDE-FGHJK-MNPQR"), CODE);
  assert.equal(readCode("o1234-56789-ABCDE-FGHJK-MNPQR"), CODE);
  assert.equal(readCode("0I234-56789-ABCDE-FGHJK-MNPQR"), CODE);
  assert.equal(readCode("0i234-56789-ABCDE-FGHJK-MNPQR"), CODE);
  assert.equal(readCode("0L234-56789-ABCDE-FGHJK-MNPQR"), CODE);
  assert.equal(readCode("0l234-56789-ABCDE-FGHJK-MNPQR"), CODE);
});

test("text that is not a code reads as nothing", () => {
  for (const text of [
    "",
    "01234-56789-ABCDE-FGHJK-MNPQ",
    "01234-56789-ABCDE-FGHJK-MNPQRS",
    "U1234-56789-ABCDE-FGHJK-MNPQR",
    "01234-56789-ABCDE-FGHJK-MNPQ!",
    "01234_56789_ABCDE_FGHJK_MNPQR",
  ])
    assert.equal(readCode(text), null, text);
});

test("the Worker accepts a new code", async () => {
  const response = await sync(
    new Request("https://onair.test/api/sync", {
      headers: { authorization: `Bearer ${newCode()}` },
    }),
    openDatabase().binding,
  );

  assert.equal(response.status, 200);
});
