import {
  blank,
  isStored,
  loadShows,
  loadSync,
  loadWaiting,
  saveShows,
  saveSync,
  saveWaiting,
} from "./storage.js";
import { episodesOf, fetchRecord, showOf } from "./tmdb.js";
import { significantSpecials } from "./tvmaze.js";
import { inTurn, pull, push } from "./sync.js";
import { newCode } from "./model/code.js";
import {
  changed,
  isLevel,
  merge,
  progressOf,
  reconcile,
  takeStored,
} from "./model/merge.js";
import {
  episodesWatched,
  knowsNamedSeasons,
  lastWatched,
  seen,
  upTo,
} from "./model/progress.js";

// Two reads of one show can end in either order. Each read takes the next number when it
// starts, and `drawn` is the number of the read that each show was last drawn from.
let reads = 0;
const drawn = {};

// The shows, and every change that can happen to them. Alpine reaches it as $store.library.
export const library = {
  shows: loadShows(),

  // The sync code of this browser, or nothing: a browser with no code keeps its shows to
  // itself and sends nothing.
  code: loadSync().code,

  // Each row of the library as the Worker last answered it. A write states the row it last
  // saw, and a conflict is settled against it.
  seen: loadSync().rows,

  // The shows whose last change did not reach the library, each against the write it still
  // needs. The change itself is not stored: a show in this list is sent as it now stands.
  waiting: loadWaiting(),

  // The shows with a write on its way, each against the number of those writes.
  sending: {},

  get unsent() {
    return Object.keys(this.waiting).length;
  },

  // Settles once every show knows its name and its episodes. Only the watch progress is
  // stored, so until this resolves a show is an id and nothing else.
  ready: Promise.resolve(),

  init() {
    if (Object.keys(this.shows).length) this.ready = this.refresh();

    // Another device changes the library while this page is out of sight or out of reach, so
    // the library is read when the page comes back from either.
    const level = () =>
      this.level().catch(() => {
        /* keep what the browser has until the next read */
      });
    addEventListener("online", level);
    addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") level();
    });
    level();

    // The service worker answers from the copy it holds, and it says when the network then
    // gave another answer. A show that the answer is part of is read again, from the copy the
    // service worker now holds.
    navigator.serviceWorker?.addEventListener("message", (event) => {
      const id = event.data?.onair === "fresher" && showOf(event.data.url);
      if (id && this.shows[id]) this.reload(id);
    });

    // Each tab writes all of its shows on every change. A tab that does not take what another
    // tab stored writes its older shows over the newer ones with its next change.
    addEventListener("storage", (event) => {
      if (isStored(event.key)) this.reread();
    });
  },

  // What is stored replaces what this tab has in memory.
  reread() {
    takeStored(this.shows, loadShows());
    ({ code: this.code, rows: this.seen } = loadSync());
    this.waiting = loadWaiting();
    this.ready = this.name();
  },

  keep() {
    saveShows(this.shows);
    saveSync(this.code, this.seen);
  },

  // This browser and one library, or none. The rows it saw and the writes it owed belong to
  // the library it had before, so neither is kept.
  pair(code) {
    this.code = code;
    this.seen = {};
    this.waiting = {};
    saveWaiting(this.waiting);
    this.keep();
  },

  // A new library, made of the shows of this browser.
  async create() {
    this.pair(newCode());
    await Promise.all(Object.keys(this.shows).map((id) => this.send(id)));
  },

  // Another library becomes the library of this browser. `rows` is that library as it was just
  // read. The shows of this browser are added to it, or they are replaced by it.
  async join(code, rows, adding) {
    this.pair(code);
    if (!adding) this.shows = {};
    const mine = Object.keys(this.shows);

    for (const row of rows) {
      const show = this.shows[row.id];
      if (!show) this.take(row);
      else {
        this.seen[row.id] = row;
        // A show this browser adds to a library that removed it is written again.
        if (!row.deleted) Object.assign(show, merge(null, progressOf(show), row));
      }
    }
    this.keep();

    this.ready = this.name();
    await Promise.all(mine.map((id) => this.send(id)));
  },

  // The shows stay in this browser, and the rows stay in the library.
  leave() {
    this.pair(null);
  },

  // Whether the library took the change, and which write is owed if it did not.
  settle(id, took) {
    if (took) delete this.waiting[id];
    else this.waiting[id] = this.shows[id] ? "push" : "gone";
    saveWaiting(this.waiting);
  },

  // Every change the library does not have. It is sent before any row is read, or the read
  // would replace those shows with their rows.
  //
  // The waiting list states the writes that failed. A page that closes while a write is on its
  // way records nothing, so each show is also compared with the row this browser last saw.
  async catchUp() {
    const owed = new Set([
      ...Object.keys(this.waiting),
      ...changed(this.shows, this.seen),
    ]);
    for (const id of owed) await this.send(id);
  },

  // Read the library and bring this browser level with it.
  async level() {
    if (!this.code) return;
    const code = this.code;

    // The shelf is drawn first, so that the only shows with no name after the read are the
    // ones the read added.
    await this.ready;
    await this.catchUp();

    const rows = await pull(code);
    if (code !== this.code) return;

    const busy = new Set([...Object.keys(this.waiting), ...Object.keys(this.sending)]);
    const { apply, send } = reconcile(Object.keys(this.shows), this.seen, rows, busy);
    for (const row of apply) this.take(row);
    if (apply.length) this.keep();

    this.ready = this.name();
    await Promise.all(send.map((id) => this.send(id)));
  },

  // A show only the library knew is an id and nothing else until TMDB answers for it.
  name() {
    return Promise.all(
      Object.values(this.shows)
        .filter((show) => !show.name)
        .map((show) => this.reload(show.id)),
    );
  },

  // What the library says about a show replaces what this browser has.
  take(row) {
    this.seen[row.id] = row;
    if (row.deleted) delete this.shows[row.id];
    else
      this.shows[row.id] = {
        ...(this.shows[row.id] ?? blank(row.id)),
        ...progressOf(row),
      };
  },

  // One show, sent to the library as it stands when its turn comes. A removed show is sent as
  // a removal. A browser with no code sends nothing.
  async send(id) {
    if (!this.code) return;
    this.sending[id] = (this.sending[id] ?? 0) + 1;
    const took = await inTurn(id, () => this.write(id));
    this.sending[id] -= 1;
    if (!this.sending[id]) delete this.sending[id];
    this.settle(id, took);
  },

  // Whether the library has the show as this browser has it when this returns.
  async write(id) {
    const code = this.code;

    // Each refusal brings the row another device wrote, and the next try is made on top of
    // it. Three tries are enough unless another device writes the same show without a pause.
    for (let tries = 0; tries < 3; tries += 1) {
      const [show, base] = [this.shows[id], this.seen[id]];
      if (isLevel(show, base)) return true;

      const answer = await push(code, id, {
        base: base?.updatedAt ?? null,
        ...(show ? progressOf(show) : { deleted: true }),
      });

      // The browser left this library while the write was on its way.
      if (code !== this.code) return true;
      if (!answer) return false;

      if (answer.took) this.seen[id] = answer.row;
      else this.meet(id, answer.row);
      this.keep();
    }
    return false;
  },

  // The library has a row for this show that this browser had not seen.
  meet(id, row) {
    const [show, base] = [this.shows[id], this.seen[id]];
    this.seen[id] = row;
    if (!show) return;

    // A removal wins over a change to a show that this browser knew as part of the library.
    // A show this browser added is written again.
    if (row.deleted) {
      if (base && !base.deleted) delete this.shows[id];
      return;
    }
    Object.assign(show, merge(base?.deleted ? null : base, progressOf(show), row));
  },

  save(show) {
    saveShows(this.shows);
    this.send(show.id);
  },

  async add(id) {
    this.shows[id] = await fetchRecord(id, null);
    this.save(this.shows[id]);
    this.sift(this.shows[id]);
  },

  // Which specials of a show are left to watch is TVmaze's to say. It is asked once the show
  // is on the shelf, so a show never waits for a second database to appear. When TVmaze does
  // not answer, the show keeps the answer it has.
  async sift(show) {
    const significant = await significantSpecials(show);
    if (significant) show.significant = significant;
  },

  // A backup adds to the shelf. A show the file lists takes what the file says about it, a
  // show the file does not list stays as it is, and no show is removed. The imported progress
  // is sent to the library at once, or the next read replaces it with the older row.
  async absorb(watched) {
    const ids = Object.keys(watched);
    for (const id of ids)
      this.shows[id] = { ...(this.shows[id] ?? blank(id)), ...watched[id] };
    saveShows(this.shows);

    await Promise.all(ids.map((id) => this.send(id)));
    this.ready = Promise.all(ids.map((id) => this.reload(id)));
    await this.ready;
    return ids.length;
  },

  // Only the watch progress is stored, so every load asks TMDB what a show is.
  async reload(id) {
    const mine = (reads += 1);
    try {
      const record = await fetchRecord(id, this.shows[id]);
      // A read of the library can change the show or remove it while TMDB answers. The record
      // takes the progress the show has now, and a show that is gone stays gone.
      if (!this.shows[id]) return;
      // A read that started later asked for answers that are at least as new, so a show that
      // is drawn from it is not drawn from this one.
      if (mine < (drawn[id] ?? 0)) return;
      drawn[id] = mine;
      this.shows[id] = { ...record, ...progressOf(this.shows[id]) };
      this.sift(this.shows[id]);
    } catch {
      /* leave the show as it is until the next try */
    }
  },

  async refresh() {
    await Promise.all(Object.keys(this.shows).map((id) => this.reload(id)));
  },

  // A record carries the episodes of the seasons it was fetched for. A reader who looks at
  // another season asks TMDB for that one, and a later read of the record asks for it too.
  async openSeason(show, number) {
    if (show.episodes.some((episode) => episode.season === number)) return;
    show.episodes = [...show.episodes, ...(await episodesOf(show.id, number))];
  },

  // One episode, marked or cleared.
  mark(show, season, episode, watched) {
    const rest = seen(show, season).filter((one) => one !== episode);
    this.applyMarks(show, {
      ...show.watched,
      [season]: watched ? [...rest, episode].sort((a, b) => a - b) : rest,
    });
  },

  // Every episode up to and including this one, marked. A mark past it stays.
  markUpTo(show, season, episode) {
    const marks = { ...show.watched };
    for (const [number, episodes] of Object.entries(upTo(show, season, episode)))
      marks[number] = [...new Set([...seen(show, number), ...episodes])].sort(
        (a, b) => a - b,
      );
    this.applyMarks(show, marks);
  },

  applyMarks(show, marks) {
    const before = episodesWatched(show);
    show.watched = Object.fromEntries(
      Object.entries(marks).filter(([, episodes]) => episodes.length),
    );
    // When an episode was last marked watched, which a change that only clears marks does not
    // move. Nothing reads it yet.
    if (episodesWatched(show) > before)
      show.markedAt = new Date().toISOString();
    this.save(show);

    // A record carries the episodes of the seasons it was fetched for, so a mark that names
    // another one has to ask TMDB for its titles. The card names the next episode.
    if (!knowsNamedSeasons(show)) this.reload(show.id);
  },

  rate(show, value) {
    show.rating = value || null;
    this.save(show);
  },

  drop(show) {
    show.dropped = true;
    this.save(show);
  },
  restore(show) {
    show.dropped = false;
    this.save(show);
  },

  remove(id) {
    delete this.shows[id];
    saveShows(this.shows);
    this.send(id);
  },
};
