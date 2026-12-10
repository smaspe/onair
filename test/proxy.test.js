import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker/index.js";
import { showOf } from "../public/js/tmdb.js";

// The `Cache-Control` of one answer of the proxy, with one answer in place of TMDB.
const cacheControlOf = async (t, path, body) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body)));
  const response = await worker.fetch(new Request(`https://onair.test/api${path}`), {
    TMDB_KEY: "key",
  });
  return response.headers.get("cache-control");
};

// The browser cache and the Cloudflare cache both read this header. A cache that may serve an
// expired answer serves the air dates of the last visit to a reader who comes once a day.
test("no cache serves an answer of the proxy after its time", async (t) => {
  assert.equal(
    await cacheControlOf(t, "/tv/1399", { status: "Returning Series" }),
    "public, max-age=21600",
  );
  assert.equal(
    await cacheControlOf(t, "/tv/1399", { status: "Ended" }),
    "public, max-age=604800",
  );
  assert.equal(await cacheControlOf(t, "/tv/1399/season/2", {}), "public, max-age=86400");
});

test("the show, its seasons and its posters are the addresses a record is made of", () => {
  const at = (path) => showOf(`https://onair.test${path}`);

  assert.equal(at("/api/tv/1399"), "1399");
  assert.equal(at("/api/tv/1399/season/2"), "1399");
  assert.equal(at("/api/tv/1399/images?include_image_language=fr"), "1399");
  assert.equal(at("/api/tv/1399/recommendations"), undefined);
  assert.equal(at("/api/tv/1399/external_ids"), undefined);
  assert.equal(at("/api/genre/tv/list"), undefined);
  assert.equal(showOf("https://api.tvmaze.com/shows/82/episodes?specials=1"), undefined);
});
