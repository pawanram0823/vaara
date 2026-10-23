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
const { getStore } = require("@netlify/blobs");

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

function boardsStore() {
  return getStore({
    name: "vaara-guest-boards",
    siteID: process.env.NETLIFY_SITE_ID,
    token: process.env.NETLIFY_TOKEN,
  });
}

exports.handler = async function (event, context) {
  const headers = { "Content-Type": "application/json" };

  try {
    const store = boardsStore();

    if (event.httpMethod === "GET") {
      const id = (event.queryStringParameters || {}).id || "";
      if (!ID_RE.test(id)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
      }
      const board = await store.get(id, { type: "json" });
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
      return { statusCode: 200, headers, body: JSON.stringify(board) };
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
        return { statusCode: 200, headers, body: JSON.stringify({ id }) };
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
        return { statusCode: 200, headers, body: JSON.stringify(board) };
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
        if (!Array.isArray(board.guests) || index >= board.guests.length) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Guest not found" }) };
        }
        board.guests[index].status = status;
        board.guests[index].count = clampCount(status, board.guests[index].count || 1);
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(board) };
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
        if (!Array.isArray(board.guests)) board.guests = [];
        if (board.guests.length >= MAX_GUESTS) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Guest list is full" }) };
        }
        board.guests.push({ name, status: "Pending", count: 0 });
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(board) };
      }

      if (body.action === "deleteBoard") {
        const id = String(body.id || "");
        if (!ID_RE.test(id)) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid board id" }) };
        }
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
        board.hostDishes = dishes;
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(board) };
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
        if (!Array.isArray(board.guests) || index >= board.guests.length) {
          return { statusCode: 404, headers, body: JSON.stringify({ error: "Guest not found" }) };
        }
        board.guests.splice(index, 1);
        await store.setJSON(id, board);
        return { statusCode: 200, headers, body: JSON.stringify(board) };
      }

      return { statusCode: 400, headers, body: JSON.stringify({ error: "Unknown action" }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Something went wrong" }) };
  }
};
