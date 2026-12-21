// A copy of the build that esm.sh serves for alpinejs@3.17.0. The name of the file states the
// version, so a new version is a new file in the list of the service worker.
import Alpine from "./vendor/alpinejs-3.17.0.js";
import { library } from "./js/library.js";
import { pairing } from "./js/pairing.js";
import { recommended } from "./js/recommended.js";
import { transfer } from "./js/transfer.js";
import { fetchRecord, imageAt, searchTv } from "./js/tmdb.js";
import { significantSpecials } from "./js/tvmaze.js";
import { grouped, readCode } from "./js/model/code.js";
import {
  SPECIALS,
  countedSpecials,
  episodesBehind,
  episodesWatched,
  isEnded,
  isWatched,
  lastWatched,
  missingUpTo,
  nextUnwatched,
  seen,
  specialsBehind,
  titleAt,
  today,
} from "./js/model/progress.js";
import {
  STATES,
  daysSince,
  englishTitleOf,
  groupsOf,
  stateOf,
  titleOf,
  totalEpisodes,
} from "./js/model/state.js";

// Written out where there is room for it, and shortened where there is not. `S01E02` is a
// database key, not something to read.
const code = (at) => `Season ${at.season} - Episode ${at.episode}`;
const brief = (at) => `S${at.season} - E${at.episode}`;

// An air date is a calendar day, not an instant. `new Date("2026-09-10")` is midnight at
// Greenwich, which is still the ninth for a reader in the Americas, so the day is built in the
// reader's own time and compared against their own date.
const dayOf = (date) => new Date(`${date}T00:00:00`);

const airs = (date) => {
  const days = Math.round((dayOf(date) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 7) return `in ${days} days`;
  return dayOf(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

const aired = (date) =>
  dayOf(date).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

// How long ago, for a count of days. `airs` says the same thing forwards.
const ago = (days) => {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
};

// The TMDB ids of the networks whose mark is drawn in pale colours, which do not read on a white
// plate. Each of these marks was compared on a white and a dark plate in 2026-12.
const PALE_MARKS = new Set([
  26, // Channel 4
  318, // STARZ
  3, // BBC Three
  9, // ITV1
  453, // Hulu
]);

// The address says which shelf is on the page, or which show is open: `#/discover`,
// `#/show/1399`. An address that says neither is the first shelf.
const TABS = [...STATES.map((state) => state.key), "discover"];

const placeOf = (hash) => {
  const [, first, second] = hash.split("/");
  if (first === "show" && /^\d+$/.test(second ?? "")) return { show: Number(second) };
  return { tab: TABS.includes(first) ? first : TABS[0] };
};

// A shelf reads a show the way a poster does: a picture, a count, and one line that says what
// happens next. Everything else waits for the sheet.
const shelf = () => ({
  tab: "available",
  open: null,
  // Searching happens over the shelf rather than above it: a result is a way in, not a row.
  finding: false,
  // A show found by searching, held long enough to look at before deciding to track it.
  preview: null,
  // How far the open sheet is scrolled, in pixels. The stylesheet turns it into the exchange
  // between the name on the picture and the name on the bar. Each show starts at the top.
  scrolled: 0,
  // Which seasons the reader has opened. Held here, not on the <details>, because the element
  // is rebuilt when its episodes arrive and would otherwise shut itself.
  unfolded: [],
  // Whether a sheet lists the extras of a show. A choice this reader made, and it is kept.
  extrasShown: false,
  // Whether a show is called by its English title instead of its original one. A choice this
  // reader made, and it is kept.
  englishTitles: false,
  query: "",
  results: [],
  note: "",
  // "" follows the system. Anything else is a choice this reader made and it is kept.
  theme: "",
  // The sync dialog is folded away until someone wants it.
  joining: false,
  // The code that a link brought, as the link wrote it. The sync dialog takes it from here.
  invited: "",

  get groups() {
    return groupsOf(this.$store.library.shows, this.title);
  },
  get showing() {
    return this.tab === "discover"
      ? this.$store.recommended.visible
      : this.groups[this.tab];
  },
  // Discover says why it has nothing in its own words, so the shelf does not say it again
  // underneath.
  get bare() {
    return (
      !this.showing.length &&
      !(this.tab === "discover" && this.$store.recommended.note)
    );
  },

  // A tab and a show are each an entry in the history of the browser, so Back goes to the one
  // before. The entry records that the app made it.
  visit(hash) {
    if (hash === location.hash) return;
    history.pushState({ pushed: true }, "", hash);
    this.arrive();
  },

  go(where) {
    if (where !== this.tab) this.visit(`#/${where}`);
  },

  // Draw what the address says. An open show keeps the shelf behind it.
  //
  // Suggestions cost a request for every show you watch, so nothing is asked until the tab is
  // opened.
  async arrive() {
    const place = placeOf(location.hash);
    this.open = null;
    this.preview = null;
    this.unfolded = [];
    this.catchUp = null;

    if (place.tab) {
      this.tab = place.tab;
      if (place.tab === "discover")
        this.$store.recommended.load(
          this.$store.library.shows,
          this.title,
          this.$store.library.ready,
        );
      this.reveal();
      return;
    }

    // The reader can leave while a request is out, so each answer is used only when the
    // address still says this show.
    const here = () => placeOf(location.hash).show === place.show;

    // Until the library is ready, a tracked show is an id with no seasons.
    await this.$store.library.ready;
    if (!here()) return;
    if (this.$store.library.shows[place.show]) {
      this.open = place.show;
      this.unfolded = this.opening(place.show);
      return;
    }

    // A show that is not tracked: a search result, or a suggestion.
    const record = await fetchRecord(place.show, null);
    if (!here()) return;
    this.preview = record;

    // The library asks TVmaze about the shows it tracks. This one is not tracked, so the sheet
    // asks, after it is drawn.
    const significant = await significantSpecials(record);
    if (significant && this.preview?.id === record.id)
      this.preview.significant = significant;
  },
  get show() {
    return this.preview ?? (this.open ? this.$store.library.shows[this.open] : null);
  },
  get tracked() {
    return !!this.show && !this.preview;
  },

  // Changes this browser made that the library has not taken. A browser with no sync code has
  // no library to be behind: everything it does is already where it belongs.
  get waitingHere() {
    return this.$store.library.unsent;
  },
  get syncSays() {
    if (!this.$store.library.code) return "Sync your shows across devices";
    if (this.waitingHere) {
      const shows = this.waitingHere === 1 ? "show has" : "shows have";
      return `${this.waitingHere} ${shows} changes that have not reached your other devices`;
    }
    return "This browser syncs its shows with your other devices";
  },

  // The poster in the language of the title the shelf shows. A search result and a suggestion
  // have only the English poster.
  poster(show) {
    return (!this.englishTitles && show.originalPosterPath) || show.posterPath;
  },
  tile(show) {
    return imageAt(this.poster(show), 342);
  },
  get title() {
    return this.englishTitles ? englishTitleOf : titleOf;
  },
  // The other title, shown beside the title only when the two differ.
  translated(show) {
    const other = this.englishTitles ? titleOf(show) : englishTitleOf(show);
    return other !== this.title(show) ? other : "";
  },

  // A show with no artwork, or artwork that does not load, stands as its own initials on a
  // colour taken from its id, so the shelf keeps its shape and each gap is still one show.
  hue: (show) => (Number(show.id) * 61) % 360,
  initials(show) {
    return (this.title(show) || "?")
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0])
      .join("")
      .toUpperCase();
  },
  // A record fetched before backdrops were kept has none, and the poster stands in.
  hero(show) {
    return imageAt(show.backdropPath, 780) || imageAt(this.poster(show), 500);
  },
  logo: (show) => imageAt(show.networkLogo, 154),
  pale: (show) => PALE_MARKS.has(show.networkId),
  behind: episodesBehind,
  // A special has no number in the run of the show, so it is named by its title. It is what
  // comes next only when every numbered episode is watched.
  nextCode: (show) => {
    const at = nextUnwatched(show);
    if (at) return code(at);
    const special = specialsBehind(show)[0];
    return special ? `Special - ${special.title}` : "";
  },
  // How far the reader got, for the line that says so.
  furthest: (show) => {
    const at = lastWatched(show);
    return at ? `up to ${code(at)}` : "not started";
  },
  code,
  brief,
  airs,
  aired,
  today,

  // The episodes of the run and the specials that count with them. A marked extra is on neither
  // side of the fraction.
  through(show) {
    const counted = countedSpecials(show);
    const all = totalEpisodes(show) + counted.length;
    const watched =
      episodesWatched(show) -
      seen(show, SPECIALS).length +
      counted.filter((special) => isWatched(show, SPECIALS, special.episode))
        .length;
    return all ? Math.round((watched / all) * 100) : 0;
  },

  // The one thing a poster says beyond the picture: what everyone makes of a suggestion, when
  // the next episode comes, or how long ago the last one arrived. How far behind you are does
  // not answer the last of those — a show you are ninety episodes behind on can have had
  // nothing new for years. A week is the window, and past it the poster says nothing.
  chip(show) {
    if (this.tab === "discover")
      return show.vote ? { say: `★ ${show.vote.toFixed(1)}`, kind: "" } : null;
    if (this.tab === "comingUp" && show.upcoming?.length)
      return { say: airs(show.upcoming[0].airDate), kind: "" };

    const days = daysSince(show);
    return days === null ? null : { say: ago(days), kind: "new" };
  },

  // Which of your shows put a suggestion on the shelf. A caption under a poster has room for
  // one name, so it names one and counts the rest.
  because(show) {
    const from = show.from ?? [];
    if (!from.length) return show.genres?.[0] ?? "";
    const rest = from.length - 1;
    return `because you watch ${from[0]}${rest ? ` +${rest}` : ""}`;
  },

  // The sheet has room for all of them. A record fetched from TMDB includes no reason, so the
  // reason comes from the suggestion the sheet was opened from.
  backing(show) {
    return this.$store.recommended.items.find((item) => item.id === show.id)?.from ?? [];
  },

  // One line under a poster, saying what would happen next rather than repeating the badge.
  caption(show) {
    if (this.tab === "discover") return this.because(show);
    const state = stateOf(show);
    if (state === "available") {
      const at = nextUnwatched(show);
      if (at) return `${brief(at)} · ${titleAt(show, at)}`.replace(/ · $/, "");
      const special = specialsBehind(show)[0];
      return special ? `Special · ${special.title}` : "";
    }
    if (state === "comingUp")
      return `${brief(show.upcoming[0])} · ${airs(show.upcoming[0].airDate)}`;
    if (state === "dropped") {
      const at = lastWatched(show);
      return at ? `stopped at ${brief(at)}` : "never started";
    }
    if (state === "finished" || state === "unstarted")
      return `${totalEpisodes(show)} episodes`;
    return show.network || "still running";
  },

  // TMDB does not say which season a special belongs to. Its air date does: a special is listed
  // with the last season that began on or before that day. A special with no such season is
  // listed in a section of its own, after the seasons.
  //
  // A special that TVmaze does not call significant is an extra. The extras are listed only
  // when the reader asks for them, and they start folded. Until TVmaze answers, every special
  // is listed as a special.
  //
  // The tally of a season counts its episodes and the specials TVmaze calls significant. The
  // total shows the two apart, "6+1", because the season itself still has six episodes.
  seasonsOf(show) {
    const homeOf = (special) =>
      show.seasons.findLast(
        (season) => season.airDate && season.airDate <= special.airDate,
      )?.number ?? SPECIALS;
    const isExtra = (special) =>
      !!show.significant && !show.significant.includes(special.episode);
    const specialsOf = (number) =>
      (show.specials ?? []).filter(
        (special) => homeOf(special) === number && !isExtra(special),
      );
    const extrasOf = (number) =>
      this.extrasShown
        ? (show.specials ?? []).filter(
            (special) => homeOf(special) === number && isExtra(special),
          )
        : [];
    const asides = (lists) => lists.filter((list) => list.rows.length);
    const watchedOf = (specials) =>
      specials.filter((special) => isWatched(show, SPECIALS, special.episode))
        .length;

    const seasons = show.seasons.map((season) => {
      const specials = specialsOf(season.number);
      const counted = show.significant ? specials : [];
      return {
        ...season,
        episodes: (show.episodes ?? []).filter((e) => e.season === season.number),
        asides: asides([
          { label: "Specials", rows: specials, open: true },
          { label: "Extras", rows: extrasOf(season.number), open: false },
        ]),
        count: season.episodeCount + counted.length,
        total: counted.length
          ? `${season.episodeCount}+${counted.length}`
          : `${season.episodeCount}`,
        watched:
          seen(show, season.number).filter(
            (episode) => episode <= season.episodeCount,
          ).length + watchedOf(counted),
      };
    });

    const [specials, extras] = [specialsOf(SPECIALS), extrasOf(SPECIALS)];
    if (!specials.length && !extras.length) return seasons;
    return [
      ...seasons,
      {
        number: SPECIALS,
        episodes: specials,
        asides: asides([{ label: "Extras", rows: extras, open: false }]),
        count: specials.length + extras.length,
        total: `${specials.length + extras.length}`,
        watched: watchedOf([...specials, ...extras]),
      },
    ];
  },

  isWatched,

  // The specials arrive with the record, so their section has nothing to ask TMDB for.
  fold(show, number, isOpen) {
    this.unfolded = isOpen
      ? [...new Set([...this.unfolded, number])]
      : this.unfolded.filter((n) => n !== number);
    if (isOpen && number !== SPECIALS)
      this.$store.library.openSeason(show, number);
  },

  // The seasons that carry a score. A fall-off is the thing you want to see before you commit.
  get curve() {
    const rated = this.show.seasons.filter((season) => season.score);
    const peak = Math.max(...rated.map((season) => season.score), 1);
    return rated.map((season) => ({
      ...season,
      height: Math.round((season.score / peak) * 100),
      here: season.number === (nextUnwatched(this.show)?.season ?? 0),
    }));
  },

  // Pressing an episode marks that episode, and pressing it again clears it. Nothing before it
  // is touched, because watching out of order and skipping an episode are ordinary.
  //
  // Marking one episode while earlier ones are unmarked is also how somebody who has watched
  // the lot says so, which is what the offer below is for.
  catchUp: null,

  tap(show, season, episode) {
    const watched = isWatched(show, season, episode);
    this.$store.library.mark(show, season, episode, !watched);

    // Counted after the mark, so the episode just pressed is not one of them.
    const behind = watched ? 0 : missingUpTo(show, season, episode);
    this.catchUp = behind ? { season, episode, behind } : null;
  },

  takeCatchUp(show) {
    this.$store.library.markUpTo(show, this.catchUp.season, this.catchUp.episode);
    this.catchUp = null;
  },

  // Typing settles before the search runs, so a title costs one request rather than one per
  // letter. The number that comes back names the search it belongs to, and a slow answer to
  // an older search is dropped.
  asked: 0,
  pending: 0,

  typed() {
    clearTimeout(this.pending);
    if (!this.query.trim()) {
      this.results = [];
      this.note = "";
      return;
    }
    this.pending = setTimeout(() => this.run(), 600);
  },

  async run() {
    clearTimeout(this.pending);
    if (!this.query.trim()) return;
    const mine = ++this.asked;
    this.note = "searching…";
    try {
      const found = await searchTv(this.query);
      if (mine !== this.asked) return;
      this.results = found;
      this.note = found.length ? "" : "nothing found";
    } catch {
      if (mine !== this.asked) return;
      this.results = [];
      this.note = "search failed";
    }
  },

  // A result opens the same sheet a shelved show does, so the decision to track one is made
  // after looking at it rather than before.
  find() {
    this.finding = true;
    this.$nextTick(() => this.$refs.query?.focus());
  },

  // The search is hidden, not thrown away: ⌘K brings back what was found, so looking at one
  // result does not cost the others.
  look(id) {
    this.finding = false;
    this.visit(`#/show/${id}`);
  },

  // The tracked record replaces the previewed one before the preview goes, or the sheet has
  // no show to draw for as long as the fetch takes and shuts itself in the meantime.
  // Marks the show that has just arrived, so the shelf can say where it landed. A shelf sorts
  // by title, so a new poster appears wherever its name puts it and not at the end.
  arrived: null,
  fading: 0,

  async track() {
    const id = this.preview.id;
    await this.$store.library.add(id);
    this.open = id;
    this.unfolded = this.opening(id);
    this.preview = null;
    this.tab = "available";
    this.arrived = id;
    clearTimeout(this.fading);
    this.fading = setTimeout(() => (this.arrived = null), 4000);
  },

  // Once the sheet is closed, the card it left behind is brought into view.
  reveal() {
    if (!this.arrived) return;
    this.$nextTick(() =>
      document
        .querySelector(`[data-show="${this.arrived}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  },

  // The open show closes.
  shut() {
    if (placeOf(location.hash).tab) return;

    // A show the app opened closes by going back to the entry before it. A show opened from
    // its address has no entry of the app before it, so its entry becomes the shelf.
    if (history.state?.pushed) return history.back();
    history.replaceState(null, "", `#/${this.tab}`);
    this.arrive();
  },

  // The season with the next episode to watch starts unfolded, but it is unfolded like any
  // other: put in the list, and taken out again when the reader closes it. A season held open
  // by a rule cannot be shut.
  opening(id) {
    const show = this.$store.library.shows[id];
    return [show && nextUnwatched(show)?.season].filter(Boolean);
  },

  // Three answers, and the third one is to have no answer: no attribute and no stored key,
  // which is what leaves the page following the system.
  themes: [
    { value: "light", mark: "☀", name: "Bright" },
    { value: "dark", mark: "☾", name: "Dark" },
    { value: "", mark: "◐", name: "Auto" },
  ],

  pick(choice) {
    this.theme = choice;
    if (choice) document.documentElement.dataset.theme = choice;
    else delete document.documentElement.dataset.theme;
    try {
      if (choice) localStorage.setItem("onair.theme", choice);
      else localStorage.removeItem("onair.theme");
    } catch {
      /* the choice holds for this page either way */
    }
  },

  showExtras(shown) {
    this.extrasShown = shown;
    try {
      if (shown) localStorage.setItem("onair.extras", "shown");
      else localStorage.removeItem("onair.extras");
    } catch {
      /* the choice holds for this page either way */
    }
  },

  // A suggestion names the shows of yours that put it there, so the suggestions are read again
  // under the new titles.
  showEnglish(shown) {
    this.englishTitles = shown;
    try {
      if (shown) localStorage.setItem("onair.titles", "english");
      else localStorage.removeItem("onair.titles");
    } catch {
      /* the choice holds for this page either way */
    }
    if (this.$store.recommended.loaded)
      this.$store.recommended.reload(this.$store.library.shows, this.title);
  },

  // The page is drawn from the copy the worker held, so a page that has been deployed since is
  // already on screen by the time the worker finds out. Starting again is the reader's to make.
  renewed: false,

  // A link from another browser states its sync code in the fragment. The fragment is taken
  // out of the address at once, so the code is not in the history of this browser and not in
  // a copy of the address. Nothing is joined here: the dialog opens and asks.
  invite() {
    const stated = new URLSearchParams(location.hash.slice(1)).get("sync");
    if (stated === null) return;
    history.replaceState(null, "", location.pathname + location.search);

    const code = readCode(stated);
    if (!code) return;
    this.invited = grouped(code);
    this.joining = true;
  },

  init() {
    this.theme = document.documentElement.dataset.theme || "";
    try {
      this.extrasShown = localStorage.getItem("onair.extras") === "shown";
      this.englishTitles = localStorage.getItem("onair.titles") === "english";
    } catch {
      /* a browser that refuses storage keeps the defaults: no extras, and original titles */
    }
    this.invite();
    // A link that is opened in a tab that already shows this page changes the fragment and
    // does not load the page again.
    addEventListener("hashchange", () => this.invite());
    navigator.serviceWorker?.addEventListener("message", (event) => {
      if (event.data?.onair === "renewed") this.renewed = true;
    });

    // The worker reads the shell only when a page asks it to. A page asks when it opens, and
    // again whenever the reader comes back to the tab, which is how a page left open for a
    // week finds out that the app was deployed again.
    const look = () =>
      navigator.serviceWorker?.controller?.postMessage({ onair: "look" });
    look();
    addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") look();
    });
    // Back, Forward and an address the reader types each change the hash.
    addEventListener("hashchange", () => this.arrive());
    this.arrive();

    addEventListener("keydown", (event) => {
      // Escape closes what is on top. The browser asks the sheet to close with a `cancel`
      // event. Search and sync are closed here, and the browser is told to do nothing more:
      // a search field would empty itself, and the browser would then ask the sheet under
      // the dialog to close too. Search opens over sync, so search closes first.
      if (event.key === "Escape" && (this.finding || this.joining)) {
        event.preventDefault();
        if (this.finding) this.finding = false;
        else this.joining = false;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        this.find();
      }
    });
  },
});

Alpine.store("library", library);
Alpine.store("recommended", recommended);
Alpine.data("shelf", shelf);
Alpine.data("transfer", transfer);
Alpine.data("pairing", pairing);
Alpine.magic("states", () => STATES);
Alpine.magic("isEnded", () => isEnded);
Alpine.start();
