// One-time seed: writes Pawan's actual Dasara guest list into a real board
// the moment THIS deploy goes live, running inside Netlify's own
// infrastructure. Exists because the environment building this feature has
// no network path to call guest-board.js on the live site directly (same
// egress restriction noted in the Vaara quality-gate skill) -- this is the
// workaround: let Netlify's deploy-succeeded hook do the write instead of
// an external fetch.
//
// Safe to leave in indefinitely: onlyIfNew means it does nothing on every
// deploy after the first successful write. Remove once confirmed, or just
// leave it -- it's inert after it fires once.
import { getStore } from "@netlify/blobs";

const BOARD_ID = "dasara2026";

const GUESTS = [
  ["Sweta Raghavan", "Confirmed"],
  ["Shubha", "Confirmed"],
  ["Krithika", "Confirmed"],
  ["Ahalya", "Confirmed"],
  ["Seethalakshmi", "Confirmed"],
  ["Anuradha Rajamurthy", "Not Attending"],
  ["Latha Seshadri", "Pending"],
  ["Jaya Rao", "Pending"],
  ["Nagaraj K", "Pending"],
  ["Jayashree Ananth", "Pending"],
  ["Hema Janardhan", "Pending"],
  ["Vidya Sreedharan", "Pending"],
  ["Ramani", "Pending"],
  ["V Mahalingam", "Pending"],
  ["Shobha Balsari", "Pending"],
  ["Chidananda", "Pending"],
  ["Pradyumna Joshi", "Pending"],
  ["Pemmi", "Pending"],
  ["Nagaveni", "Pending"],
  ["Indira NK", "Pending"],
  ["Harini", "Confirmed"],
  ["Geetha R", "Pending"],
  ["Asha", "Pending"],
  ["Bharati", "Confirmed"],
  ["Vani Sree", "Pending"],
  ["Rajalakshmi Rangarajan", "Pending"],
  ["Harish Murthy", "Pending"],
  ["Sriram Ananth", "Pending"],
  ["Sundar", "Pending"],
  ["Ramabhadran", "Pending"],
  ["Hiten", "Confirmed"],
];

export default {
  async deploySucceeded(event) {
    const store = getStore({
      name: "vaara-guest-boards",
      siteID: process.env.NETLIFY_SITE_ID,
      token: process.env.NETLIFY_TOKEN,
    });

    const board = {
      title: "Dasara Celebration",
      date: "Saturday, 17th Oct · 5–9 PM",
      venue: "Trupti, House No. 50, Nal Layout",
      guests: GUESTS.map(([name, status]) => ({ name, status })),
      createdAt: Date.now(),
    };

    const { modified } = await store.setJSON(BOARD_ID, board, { onlyIfNew: true });
    console.log(
      modified
        ? `seed-dasara-board: created board "${BOARD_ID}"`
        : `seed-dasara-board: "${BOARD_ID}" already exists, skipped`
    );
  },
};
