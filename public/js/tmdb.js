import { SPECIALS, lastWatched, nextUnwatched } from "./model/progress.js";

// The Worker on this origin holds the TMDB key and forwards these paths. Same origin, so
// no CORS, and no key ever reaches the browser.
const BASE = "/api";
// TMDB serves an image at a set of fixed widths. A box that draws one larger asks for one of
// the larger ones, or the browser scales 185px up and it looks it. A poster is upright and a
// backdrop is wide, and both are addressed this way.
export const imageAt = (path, width) =>
  path ? `https://image.tmdb.org/t/p/w${width}${path}` : "";

// The cache in front of the Worker is keyed on the whole address, so a request with no
// parameters must not carry an empty `?`: that would be a second key for the same answer.
const get = async (path, params = {}) => {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(BASE + path + (query ? `?${query}` : ""));
  if (!response.ok) throw new Error("tmdb-error-" + response.status);
  return response.json();
};

// The id of the show whose record an address is part of, or nothing. A record is made of the
// answers for the show, for its seasons and for its posters.
export const showOf = (address) =>
  /^\/api\/tv\/(\d+)(\/season\/\d+|\/images)?$/.exec(new URL(address).pathname)?.[1];

// A show the watcher does not track yet: a search hit, or something suggested.
const showRow = (result, names) => ({
  id: result.id,
  name: result.name,
  originalName: result.original_name || "",
  originalLanguage: result.original_language || "",
  posterPath: result.poster_path,
  year: result.first_air_date?.slice(0, 4) || "—",
  vote: result.vote_average,
  votes: result.vote_count,
  overview: result.overview || "",
  genres: (result.genre_ids || [])
    .map((genreId) => names.get(genreId))
    .filter(Boolean),
});

// How long a show is tells a pilot apart from the series it became, and the search
// results do not carry it.
const withSize = async (row) => {
  try {
    const details = await get(`/tv/${row.id}`);
    return {
      ...row,
      seasonTotal: details.number_of_seasons,
      episodeTotal: details.number_of_episodes,
      kind: details.type === "Scripted" ? "" : details.type || "",
    };
  } catch {
    return row;
  }
};

export const searchTv = async (query) => {
  const [data, names] = await Promise.all([
    get("/search/tv", { query }),
    genreNames(),
  ]);
  const rows = (data.results || [])
    .slice(0, 8)
    .map((result) => showRow(result, names));
  return Promise.all(rows.map(withSize));
};

const episodeRef = (episode) => {
  if (!episode || !episode.air_date) return null;
  return {
    season: episode.season_number,
    episode: episode.episode_number,
    airDate: episode.air_date,
    title: episode.name || "",
  };
};

// TMDB names the genres once; recommendations only carry their ids. Every suggested show asks
// for the names at the same moment, so what is held is the request and not its answer: a
// second caller waits for the first request rather than making one of its own.
let genres = null;
const genreNames = () =>
  (genres ??= get("/genre/tv/list")
    .then((data) => new Map((data.genres || []).map((genre) => [genre.id, genre.name])))
    .catch(() => new Map()));

export const fetchRecommendations = async (id) => {
  const [data, names] = await Promise.all([
    get(`/tv/${id}/recommendations`),
    genreNames(),
  ]);
  return (data.results || []).map((result) => showRow(result, names));
};

// What IMDb calls the show, or nothing when TMDB does not know. Another database is asked about
// the same show by this id.
export const imdbIdOf = async (id) =>
  (await get(`/tv/${id}/external_ids`)).imdb_id || "";

export const episodesOf = async (id, number) => {
  try {
    const season = await get(`/tv/${id}/season/${number}`);
    return (season.episodes || []).map(episodeRef).filter(Boolean);
  } catch {
    return [];
  }
};

// The best rated poster in the language the show was made in, or nothing when TMDB has none.
// TMDB answers in English, so the poster of the show is already the one of a show made in
// English.
const originalPoster = async (id, language) => {
  if (!language || language === "en") return "";
  try {
    const { posters = [] } = await get(`/tv/${id}/images`, {
      include_image_language: language,
    });
    const best = posters
      .filter((poster) => poster.iso_639_1 === language)
      .sort((a, b) => b.vote_average - a.vote_average)[0];
    return best?.file_path ?? "";
  } catch {
    return "";
  }
};

// The stored record for a show. `existing` keeps the watch progress.
export const fetchRecord = async (id, existing) => {
  const details = await get(`/tv/${id}`);
  const seasons = (details.seasons || [])
    .filter((season) => season.season_number > 0 && season.episode_count > 0)
    .map((season) => ({
      number: season.season_number,
      episodeCount: season.episode_count,
      // The day the season began. A special is placed by this date.
      airDate: season.air_date || "",
      // What everyone made of that season. It arrives with the show, and it is the one
      // number that says whether a series falls off before you commit to it.
      score: season.vote_average || null,
    }));

  // The request starts here and is read at the end, so the seasons do not wait for it.
  const specials = (details.seasons || []).some(
    (season) => season.season_number === SPECIALS && season.episode_count > 0,
  )
    ? episodesOf(id, SPECIALS)
    : [];
  const poster = originalPoster(id, details.original_language);

  const watched = existing?.watched ?? {};
  const held = { seasons, watched };
  const furthest = lastWatched(held);
  const next = details.next_episode_to_air;

  // The card names three episodes: the furthest watched, the next one to watch, and the one
  // still to air.
  const wanted = new Set(
    [furthest?.season, nextUnwatched(held)?.season].filter(Boolean),
  );
  if (next) wanted.add(next.season_number);
  if (!wanted.size) wanted.add(seasons[0]?.number || 1);
  // A record that is read again keeps each season it has, so a season that the reader opened
  // stays open.
  for (const episode of existing?.episodes ?? []) wanted.add(episode.season);
  const episodes = (
    await Promise.all([...wanted].map((number) => episodesOf(id, number)))
  ).flat();

  const upcoming = next
    ? episodes.filter((episode) => episode.airDate >= next.air_date)
    : [];

  return {
    id: details.id,
    name: details.name,
    // What the show is called where it was made. TMDB translates the name to the language of
    // the request, so a French series arrives as "The Bureau" unless this is read.
    originalName: details.original_name || "",
    originalLanguage: details.original_language || "",
    posterPath: details.poster_path,
    // The poster in the language of the original title, or nothing.
    originalPosterPath: await poster,
    // A still from the show, sixteen by nine. A poster is the wrong shape for a wide box.
    backdropPath: details.backdrop_path,
    tagline: details.tagline || "",
    vote: details.vote_average || null,
    network: details.networks?.[0]?.name || "",
    networkId: details.networks?.[0]?.id ?? null,
    networkLogo: details.networks?.[0]?.logo_path || "",
    tvStatus: details.status || "",
    seasons,
    specials: await specials,
    // The specials TVmaze calls significant, as their episode numbers. The library asks TVmaze
    // once the record is on the shelf, and a record that is read again keeps the last answer
    // until the next one arrives.
    significant: existing?.significant ?? null,
    episodes,
    last: episodeRef(details.last_episode_to_air),
    upcoming: upcoming.length ? upcoming : [episodeRef(next)].filter(Boolean),
    dropped: existing?.dropped || false,
    rating: existing?.rating ?? null,
    watched,
    markedAt: existing?.markedAt,
  };
};
