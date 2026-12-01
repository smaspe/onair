// The sync routes of the Worker on this origin. A library is the rows stored under one sync
// code: one row per show, so two devices that mark two different shows write two different
// rows.
const PATH = "/api/sync";

// The code is sent in a header and never in an address. An address is written to the history of
// the browser and to the logs of every server it reaches.
const signed = (code) => ({ authorization: `Bearer ${code}` });

// Every row of the library, the rows of removed shows included.
export const pull = async (code) => {
  const response = await fetch(PATH, { headers: signed(code) });
  if (!response.ok) throw new Error("sync-error-" + response.status);
  return (await response.json()).rows;
};

// One row, written or removed. The Worker takes the write only when `body.base` is the row as
// the library has it. The answer contains the row as the library now has it, and `took` says
// whether that is the row this call wrote. There is no answer when the Worker could not be
// reached or refused the body.
export const push = async (code, id, body) => {
  try {
    const response = await fetch(`${PATH}/${id}`, {
      method: "PUT",
      headers: { ...signed(code), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok || response.status === 409)
      return { took: response.ok, row: (await response.json()).row };
    console.error("onair: the library refused a change —", response.status);
  } catch (failure) {
    console.error("onair: a change did not reach the library —", failure.message);
  }
  return null;
};

// One write at a time for each show. A write states the row it last saw, so the second of two
// writes has to wait for the answer to the first.
const writing = new Map();

export const inTurn = (id, write) => {
  const key = Number(id);
  const next = (writing.get(key) ?? Promise.resolve()).then(write);
  writing.set(key, next);
  return next;
};
