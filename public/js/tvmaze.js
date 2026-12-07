import { imdbIdOf } from "./tmdb.js";

// TVmaze, asked by the browser. TMDB lists every special of a show under one season, a
// Christmas episode beside a blooper reel, and does not tell them apart. The editors of TVmaze
// do: each special is significant or insignificant. TVmaze takes no key and answers any origin.
const BASE = "https://api.tvmaze.com";

// TVmaze refuses a call when too many arrive in a short time from one address, and a library
// asks about all of its shows at once. A refused call is made again after a wait, and the wait doubles each
// time: about 1, 2, 4, 8 and 16 seconds. Part of each wait is random, so the shows of a library
// do not all ask again at the same moment.
const RETRIES = 5;
const REFUSED = 429;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const get = async (path, params) => {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`);
    if (response.ok) return response.json();
    if (response.status !== REFUSED || attempt === RETRIES)
      throw new Error("tvmaze-error-" + response.status);
    await pause((0.5 + Math.random() / 2) * 1000 * 2 ** attempt);
  }
};

// Two databases do not punctuate a title the same way, so letters and digits are compared.
const plain = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// The specials of a show that TVmaze calls significant, as the episode numbers TMDB gives them.
// Nothing when TVmaze cannot say: it does not know the show, or it did not answer.
//
// The two databases number specials differently, so a special is matched by the day it aired.
// When TMDB lists several specials on that day, the one with the same title is the match.
export const significantSpecials = async (show) => {
  if (!show.specials?.length) return null;
  try {
    const imdb = await imdbIdOf(show.id);
    if (!imdb) return null;
    const { id } = await get("/lookup/shows", { imdb });
    const significant = (await get(`/shows/${id}/episodes`, { specials: 1 })).filter(
      (episode) => episode.type === "significant_special",
    );

    return show.specials
      .filter((special) => {
        const sameDay = (one) => one.airDate === special.airDate;
        const candidates = significant.filter((one) => one.airdate === special.airDate);
        return (
          candidates.length > 0 &&
          (show.specials.filter(sameDay).length === 1 ||
            candidates.some((one) => plain(one.name) === plain(special.title)))
        );
      })
      .map((special) => special.episode);
  } catch {
    return null;
  }
};
