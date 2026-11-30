import { imdbIdOf } from "./tmdb.js";

// TVmaze, through the Worker on this origin. TMDB lists every special of a show under one
// season, a Christmas episode beside a blooper reel, and does not tell them apart. The editors
// of TVmaze do: each special is significant or insignificant.
const BASE = "/api/tvmaze";

const get = async (path, params) => {
  const response = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`);
  if (!response.ok) throw new Error("tvmaze-error-" + response.status);
  return response.json();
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
