// Guest board — create an event, get one shareable link. Anyone holding the
// link RSVPs for themselves: name, coming or not, and how many people they're
// bringing. The running headcount is visible on the same link, so it doubles
// as the host's live tally. No accounts: the random id in the link is the only
// key, same trust model as a shared WhatsApp group.
//
// This is the coordination side of Vaara -- lining several people up around one
// event instead of one household around a week of meals. Kept deliberately
// standalone from the main planner (own pages, own store) so it can be tried
// without touching index.html at all.
//
// Guests open a short link, /rsvp/<id>, which netlify.toml rewrites to
// guest-board.html; the page reads the id from either the query or that path.
//
// GET  /.netlify/functions/guest-board?id=...                                  -> board
// POST /.netlify/functions/guest-board  { action: "create", title, date, venue, guests?: string[] }
// POST /.netlify/functions/guest-board  { action: "rsvp", id, name, attending, count }
// POST /.netlify/functions/guest-board  { action: "updateStatus", id, index, status }   (legacy host tap)
// POST /.netlify/functions/guest-board  { action: "addGuest", id, name }                 (legacy host add)
// POST /.netlify/functions/guest-board  { action: "setClosed", id, closed }              (stop/allow new replies)
// POST /.netlify/functions/guest-board  { action: "restoreBoard", id, title, date?, venue?, note?, hostDishes?, guests?, closed? }
const { getStore } = require("@netlify/blobs");
const { safeEqual, newKey } = require("./_auth");

const MAX_GUESTS = 300;
const MAX_PARTY = 50; // sane cap on "how many of you" for one RSVP
const VALID_STATUSES = ["Pending", "Confirmed", "Not Attending", "Maybe"];
const ID_RE = /^[a-z0-9]{4,32}$/;

function genId() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no ambiguous chars (0/o, 1/l/i)
  let s = "";
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

// A guest's headcount: Confirmed counts as at least 1, anything else is 0.
function clampCount(status, raw) {
  if (status !== "Confirmed") return 0;
  let n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) n = 1;
  if (n > MAX_PARTY) n = MAX_PARTY;
  return n;
}

// Boards that were lost and must come back under their ORIGINAL id so already-
// shared links work again. Restored once, on first visit after deploy; a marker
// is written so a later deliberate delete stays deleted.
const RESTORE_SEEDS = {
  qpvrhbjf: {
    title: "Trupti's potluck",
    date: "Saturday 7 Nov, 12 PM",
    venue: "",
    note: "",
    hostDishes: ["Dal makhani", "Parota", "Nannari soda"],
    guests: [
      { name: "Subha & fam", status: "Confirmed", count: 4, dish: "Paneer sabji" },
      { name: "Krithika & family", status: "Confirmed", count: 4, dish: "Pulao and raitha" },
      { name: "Preethi & family", status: "Confirmed", count: 4, dish: "Love and affection and food" },
      { name: "Pati, Patni, Paati aur woh (Bellandureans)", status: "Confirmed", count: 4, dish: "Dessert" },
      { name: "Sriram & Family", status: "Not Attending", count: 0, dish: "" },
    ],
  },
};

function cleanGuests(list) {
  return (Array.isArray(list) ? list : [])
    .filter((g) => g && typeof g.name === "string" && g.name.trim())
    .slice(0, MAX_GUESTS)
    .map((g) => {
      const status = VALID_STATUSES.includes(g.status) ? g.status : "Pending";
      return {
        name: g.name.trim().slice(0, 120),
        status,
        count: clampCount(status, g.count),
        dish: status === "Confirmed" ? String(g.dish || "").trim().slice(0, 120) : "",
      };
    });
}

function boardsStore() {
  return getStore({
    name: "vaara-guest-boards",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
}

// The host key is the secret that proves "I made this board". It is handed out once, when the board is created,
// and never sent back out with the board. Boards made before host keys existed have none and stay open as they
// were, so a party link that is already out keeps working for its host.
function publicBoard(board) {
  if (!board || typeof board !== "object") return board;
  const out = Object.assign({}, board);
  delete out.hostKey;
  return out;
}
function isHost(board, event, body) {
  if (!board || !board.hostKey) return true; // an older board: no key to check
  const sent = String((body && body.hostKey) || ((event.headers || {})["x-host-key"]) || "");
  return !!sent && safeEqual(board.hostKey, sent);
}
const HOST_ONLY = { error: "Only the host can do that" };

exports.handler = async function (event, context) {
  const headers = { "Content-Type": "application/json" };

  try {
    const store = boardsStore();

    if (event.httpMethod === "GET") {
      const id = (event.queryStringParameters || {}).id || "";
      if (!ID_RE.test(id)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
      }
      let board = await store.get(id, { type: "json" });
      if (!board && RESTORE_SEEDS[id] && (await store.get("restored-" + id)) === null) {
        board = Object.assign({}, RESTORE_SEEDS[id], { guests: cleanGuests(RESTORE_SEEDS[id].guests), createdAt: Date.now() });
        await store.setJSON(id, board);
        await store.set("restored-" + id, "1");
      }
      if (!board) {
        return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
      }
      // Older boards were stored without a per-guest count; fill it in on read
      // so the page can always rely on the field being there.
      if (Array.isArray(board.guests)) {
        board.guests.forEach((g) => {
          if (typeof g.count !== "number") g.count = g.status === "Confirmed" ? 1 : 0;
        });
      }
      return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
    }

    if (event.httpMethod === "POST") {
      let body;
      try { body = JSON.parse(event.body || "{}"); }
      catch (e) { return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid JSON" }) }; }

      if (body.action === "create") {
        const title = String(body.title || "").trim().slice(0, 120);
        const date = String(body.date || "").trim().slice(0, 120);
        const venue = String(body.venue || "").trim().slice(0, 200);
        const note = String(body.note || "").trim().slice(0, 300);
        const rawGuests = Array.isArray(body.guests) ? body.guests : [];
        const guestNames = rawGuests
          .map((n) => (typeof n === "string" ? n.trim() : ""))
          .filter((n) => n.length > 0)
          .slice(0, MAX_GUESTS);

        if (!title) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Event name is required" }) };
        }

        const board = {
          title,
          date,
          venue,
          note,
          guests: guestNames.map((name) => ({ name, status: "Pending", count: 0 })),
          hostKey: newKey(),
          createdAt: Date.now(),
        };

        // Random 8-char id from a 30-char alphabet (~6.5e11 keyspace), so a
        // collision is astronomically unlikely; we still check-then-write to be
        // safe. Plain get + setJSON only -- no conditional write, which isn't
        // supported on the token-based Blobs path this site uses.
        let id = genId();
        let created = false;
        for (let attempts = 0; attempts < 6 && !created; attempts++) {
          const existing = await store.get(id);
          if (existing === null) {
            await store.setJSON(id, board);
            created = true;
          } else {
            id = genId();
          }
        }
        if (!created) {
          return { statusCode: 500, headers, body: JSON.stringify({ error: "Could not create board, try again" }) };
        }
        return { statusCode: 200, headers, body: JSON.stringify({ id, hostKey: board.hostKey }) };
      }

      // A guest RSVPs for themselves. If the name already exists (someone pre-
      // listed it, or they're changing their answer), update that entry rather
      // than adding a duplicate; otherwise append.
      if (body.action === "rsvp") {
        const id = String(body.id || "");
        const name = String(body.name || "").trim().slice(0, 120);
        // Three-way response: yes / maybe / no. Falls back to the old boolean
        // `attending` field for any older client still sending it.
        let resp = String(body.response || "").toLowerCase();
        if (!resp) resp = (body.attending === true || body.attending === "yes") ? "yes" : "no";
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        if (!name) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Please add your name" }) };
        }
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        if (board.closed) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: "This board is closed to new replies" }) };
        }
        if (!Array.isArray(board.guests)) board.guests = [];

        const status = resp === "yes" ? "Confirmed" : resp === "maybe" ? "Maybe" : "Not Attending";
        const count = clampCount(status, body.count);
        // Optional potluck contribution. Only meaningful for people coming.
        const dish = status === "Confirmed" ? String(body.dish || "").trim().slice(0, 120) : "";
        const key = name.toLowerCase();
        const existing = board.guests.find(
          (g) => typeof g.name === "string" && g.name.trim().toLowerCase() === key
        );

        if (existing) {
          existing.status = status;
          existing.count = count;
          existing.dish = dish;
        } else {
          if (board.guests.length >= MAX_GUESTS) {
            return { statusCode: 400, headers, body: JSON.stringify({ error: "This guest list is full" }) };
          }
          board.guests.push({ name, status, count, dish });
        }
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      if (body.action === "updateStatus") {
        const id = String(body.id || "");
        const index = body.index;
        const status = body.status;
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid guest index" }) };
        }
        if (!VALID_STATUSES.includes(status)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid status" }) };
        }
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        if (!isHost(board, event, body)) return { statusCode: 403, headers, body: JSON.stringify(HOST_ONLY) };
        if (!Array.isArray(board.guests) || index >= board.guests.length) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Guest not found" }) };
        }
        board.guests[index].status = status;
        board.guests[index].count = clampCount(status, board.guests[index].count || 1);
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      if (body.action === "addGuest") {
        const id = String(body.id || "");
        const name = String(body.name || "").trim().slice(0, 120);
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        if (!name) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Name is required" }) };
        }
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        if (!isHost(board, event, body)) return { statusCode: 403, headers, body: JSON.stringify(HOST_ONLY) };
        if (!Array.isArray(board.guests)) board.guests = [];
        if (board.guests.length >= MAX_GUESTS) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Guest list is full" }) };
        }
        board.guests.push({ name, status: "Pending", count: 0 });
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      // Close = stop new replies, keep everything visible. Reopen = undo.
      if (body.action === "setClosed") {
        const id = String(body.id || "");
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        if (!isHost(board, event, body)) return { statusCode: 403, headers, body: JSON.stringify(HOST_ONLY) };
        board.closed = body.closed === true;
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      // Recreate a board under a chosen id (e.g. a hard-deleted one whose link is
      // already out). Never overwrites a board that exists.
      if (body.action === "restoreBoard") {
        const id = String(body.id || "");
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        const title = String(body.title || "").trim().slice(0, 120);
        if (!title) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Event name is required" }) };
        }
        if ((await store.get(id)) !== null) {
          return { statusCode: 409, headers, body: JSON.stringify({ error: "A board with this id already exists" }) };
        }
        const board = {
          title,
          date: String(body.date || "").trim().slice(0, 120),
          venue: String(body.venue || "").trim().slice(0, 200),
          note: String(body.note || "").trim().slice(0, 300),
          hostDishes: (Array.isArray(body.hostDishes) ? body.hostDishes : [])
            .map((d) => (typeof d === "string" ? d.trim().slice(0, 80) : ""))
            .filter(Boolean)
            .slice(0, 10),
          guests: cleanGuests(body.guests),
          closed: body.closed === true,
          hostKey: newKey(),
          createdAt: Date.now(),
        };
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify({ id, hostKey: board.hostKey }) };
      }

      if (body.action === "deleteBoard") {
        const id = String(body.id || "");
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        const doomed = await store.get(id, { type: "json" });
        if (doomed && !isHost(doomed, event, body)) return { statusCode: 403, headers, body: JSON.stringify(HOST_ONLY) };
        await store.delete(id);
        return { statusCode: 200, headers, body: JSON.stringify({ deleted: true }) };
      }

      // Host sets what they're cooking themselves. Shown publicly on the potluck list.
      if (body.action === "setHostDishes") {
        const id = String(body.id || "");
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        const dishes = (Array.isArray(body.dishes) ? body.dishes : [])
          .map((d) => (typeof d === "string" ? d.trim().slice(0, 80) : ""))
          .filter((d) => d.length > 0)
          .slice(0, 10);
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        if (!isHost(board, event, body)) return { statusCode: 403, headers, body: JSON.stringify(HOST_ONLY) };
        board.hostDishes = dishes;
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      if (body.action === "removeGuest") {
        const id = String(body.id || "");
        const index = body.index;
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid guest index" }) };
        }
        const board = await store.get(id, { type: "json" });
        if (!board) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Board not found" }) };
        }
        // Deliberately NOT host-only: the public RSVP list lets any guest remove a row, same trust as a WhatsApp group.
        if (board.closed) {
          return { statusCode: 403, headers, body: JSON.stringify({ error: "This board is closed. Reopen it to remove guests" }) };
        }
        if (!Array.isArray(board.guests) || index >= board.guests.length) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Guest not found" }) };
        }
        // The list can change between a page loading and a tap, so if the page
        // sent the guest's name, remove that person, not whoever is now at the index.
        let at = index;
        if (typeof body.name === "string" && board.guests[at].name !== body.name) {
          at = board.guests.findIndex((g) => g.name === body.name);
          if (at === -1) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: "Guest not found" }) };
          }
        }
        board.guests.splice(at, 1);
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(publicBoard(board)) };
      }

      return { statusCode: 400, headers, body: JSON.stringify({ error: "Unknown action" }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Something went wrong" }) };
  }
};
