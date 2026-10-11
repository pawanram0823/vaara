// Guest board — paste a guest list, get a shareable link where anyone
// holding it can tap a name to cycle RSVP status (Pending / Confirmed /
// Not Attending). No accounts: the random id in the link is the only key,
// same trust model as a shared WhatsApp group.
//
// This is the same shape of problem as "share the duties" -- coordinating
// several people around one event instead of one household around a week
// of meals. Kept deliberately standalone from the main planner (own pages,
// own store) so it can be tried without touching index.html at all.
//
// GET  /.netlify/functions/guest-board?id=...                                  -> board
// POST /.netlify/functions/guest-board  { action: "create", title, date, venue, guests: string[] }
// POST /.netlify/functions/guest-board  { action: "updateStatus", id, index, status }
// POST /.netlify/functions/guest-board  { action: "addGuest", id, name }
const { getStore } = require("@netlify/blobs");

const MAX_GUESTS = 300;
const VALID_STATUSES = ["Pending", "Confirmed", "Not Attending"];
const ID_RE = /^[a-z0-9]{4,32}$/;

function genId() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789"; // no ambiguous chars (0/o, 1/l/i)
  let s = "";
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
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
        const rawGuests = Array.isArray(body.guests) ? body.guests : [];
        const guestNames = rawGuests
          .map((n) => (typeof n === "string" ? n.trim() : ""))
          .filter((n) => n.length > 0)
          .slice(0, MAX_GUESTS);

        if (!title) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Event name is required" }) };
        }
        if (guestNames.length === 0) {
          return { statusCode: 400, headers, body: JSON.stringify({ error: "Add at least one guest" }) };
        }

        const board = {
          title,
          date,
          venue,
          guests: guestNames.map((name) => ({ name, status: "Pending" })),
          createdAt: Date.now(),
        };

        let id = genId();
        let created = false;
        for (let attempts = 0; attempts < 6 && !created; attempts++) {
          const { modified } = await store.setJSON(id, board, { onlyIfNew: true });
          if (modified) created = true;
          else id = genId();
        }
        if (!created) {
          return { statusCode: 500, headers, body: JSON.stringify({ error: "Could not create board, try again" }) };
        }
        return { statusCode: 200, headers, body: JSON.stringify({ id }) };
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
        board.guests.push({ name, status: "Pending" });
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
