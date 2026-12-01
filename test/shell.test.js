import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const PUBLIC = new URL("../public/", import.meta.url);
const ORIGIN = "https://onair.test";

const textOf = (path) => readFileSync(new URL(`.${path}`, PUBLIC), "utf8");

const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

// The addresses that a file makes the browser load. An attribute that Alpine binds, `:src`,
// has no address in it and is not read.
const loadedBy = {
  html: (text) => [
    ...all(text, /<script\b[^>]*\ssrc="([^"]+)"/g),
    ...all(text, /<img\b[^>]*\ssrc="([^"]+)"/g),
    ...all(text, /(<link\b[^>]*>)/g)
      .filter((link) => /\srel="(stylesheet|modulepreload)"/.test(link))
      .flatMap((link) => all(link, /\shref="([^"]+)"/g)),
  ],
  js: (text) => [
    ...all(text, /\bfrom\s+"([^"]+)"/g),
    ...all(text, /\bimport\s*\(?\s*"([^"]+)"/g),
  ],
  css: (text) => all(text, /url\(\s*["']?([^"')]+)["']?\s*\)/g),
};

// Every path under public/ that a load of the page reads: the page, what the page loads, and
// what each of those files loads in its turn.
const pathsOfPage = () => {
  const found = new Set(["/"]);
  const toRead = [["/", "/index.html"]];

  while (toRead.length) {
    const [path, file] = toRead.pop();
    const loaded = loadedBy[file.split(".").pop()]?.(textOf(file)) ?? [];

    for (const address of loaded) {
      const url = new URL(address, ORIGIN + path);
      if (url.origin !== ORIGIN || found.has(url.pathname)) continue;
      found.add(url.pathname);
      toRead.push([url.pathname, url.pathname]);
    }
  }
  return [...found].sort();
};

// A service worker script has no export, so the list is read from its text.
const filesOfShell = () => {
  const [, list] = /const FILES = \[([^\]]*)\]/.exec(textOf("/sw.js"));
  return all(list, /"([^"]+)"/g).sort();
};

const page = pathsOfPage();
const shell = filesOfShell();

test("each file that a load of the page reads is in the list of the service worker", () => {
  assert.deepEqual(
    page.filter((path) => !shell.includes(path)),
    [],
  );
});

test("each file in the list of the service worker is read by a load of the page", () => {
  assert.deepEqual(
    shell.filter((path) => !page.includes(path)),
    [],
  );
});

test("each file in the list of the service worker exists", () => {
  const missing = shell
    .filter((path) => path !== "/")
    .filter((path) => !existsSync(new URL(`.${path}`, PUBLIC)));

  assert.deepEqual(missing, []);
});
