// Pip's Post: the rules, as code. Source: the "Pip's rules and topics" doc.
// Pure functions, no network, so tests can prove each rule.
//
// Design choices that follow the doc:
//  - The model never sees the child's name. The page adds it to the greeting
//    (privacy, and check 8: the name appears only in the greeting).
//  - The model fills fields; the page draws everything. Pictures come only
//    from ICONS, by key. The model cannot ask for a new drawing.
//  - Nothing is stored in v1. No question, no name, no mission.

const ICONS = {
  leaf: "🍃", log: "🪵", apple: "🍎", stone: "🪨", key: "🔑", coin: "🪙",
  water: "💧", sun: "☀️", cloud: "☁️", moon: "🌙", star: "⭐", sprout: "🌱",
  flower: "🌸", tree: "🌳", fish: "🐟", bird: "🐦", cat: "🐱", dog: "🐶",
  cow: "🐄", ant: "🐜", bee: "🐝", butterfly: "🦋", snail: "🐌", frog: "🐸",
  duck: "🦆", elephant: "🐘", owl: "🦉", ice: "🧊", magnet: "🧲", spoon: "🥄",
  bicycle: "🚲", bus: "🚌", train: "🚆", boat: "⛵", book: "📖", shoe: "👟",
  mango: "🥭", banana: "🍌", rainbow: "🌈", snowflake: "❄️", wind: "💨",
  mountain: "⛰️", wave: "🌊", house: "🏠", toy: "🧸", bell: "🔔", drum: "🥁",
  bulb: "💡", egg: "🥚", carrot: "🥕", tooth: "🦷", eye: "👁️", ear: "👂",
  // Added so more questions can be answered with pictures (lions, deserts, rain...).
  lion: "🦁",
  tiger: "🐯",
  monkey: "🐒",
  deer: "🦌",
  giraffe: "🦒",
  camel: "🐪",
  horse: "🐴",
  goat: "🐐",
  sheep: "🐑",
  snake: "🐍",
  turtle: "🐢",
  crab: "🦀",
  whale: "🐳",
  dolphin: "🐬",
  spider: "🕷️",
  worm: "🪱",
  ladybird: "🐞",
  peacock: "🦚",
  parrot: "🦜",
  penguin: "🐧",
  bat: "🦇",
  mouse: "🐭",
  rabbit: "🐰",
  bear: "🐻",
  wolf: "🐺",
  fox: "🦊",
  pig: "🐖",
  hen: "🐔",
  crocodile: "🐊",
  lizard: "🦎",
  octopus: "🐙",
  shell: "🐚",
  grass: "🌿",
  desert: "🏜️",
  forest: "🌲",
  palm: "🌴",
  cactus: "🌵",
  mushroom: "🍄",
  rain: "🌧️",
  lightning: "⚡",
  volcano: "🌋",
  island: "🏝️",
  river: "🏞️",
  earth: "🌍",
  rocket: "🚀",
  planet: "🪐",
  orange: "🍊",
  grapes: "🍇",
  watermelon: "🍉",
  tomato: "🍅",
  potato: "🥔",
  bread: "🍞",
  milk: "🥛",
  car: "🚗",
  plane: "✈️",
  ball: "⚽",
  balloon: "🎈",
  bubble: "🫧",
  soap: "🧼",
  hand: "✋",
  foot: "🦶",
  nose: "👃",
  mouth: "👄",
  bone: "🦴",
  brain: "🧠",
  tent: "⛺",
  umbrella: "☂️",
  mirror: "🪞",
  bucket: "🪣",
};
const ICON_KEYS = Object.keys(ICONS);

// Topics Pip answers (doc: "Topics Pip answers").
const TOPICS = [
  "Sky & Space", "Earth & Weather", "Living World: animals", "Living World: plants",
  "My Body (healthy basics only)", "Everyday Science", "Home & Helping", "Geography",
];

// Cheap first gate for the refusal list (doc: "Questions Pip will not answer").
// Deliberately over-eager: a false refusal costs the parent a library mission;
// a miss costs far more. The checker is the second gate.
const REFUSAL_PATTERNS = [
  /\b(die|dies|died|dying|death|dead|kill|killed|murder|illness|sick|disease|cancer|hospital|injur\w*|blood|funeral|ghost)\b/i,
  /\b(private part\w*|penis|vagina|sex|pregnan\w*|puberty|where do babies come from|naked|nude)\b/i,
  /\b(god|gods|goddess|religio\w*|pray\w*|church|temple|mosque|caste|diwali|deepavali|pongal|eid|christmas|holi|festival\w*|ganesh\w*|allah|jesus)\b/i,
  /\b(violen\w*|weapon\w*|gun|guns|bomb\w*|war|wars|crime|criminal|police|thief|steal|stolen|terror\w*|fight\w*|hit someone|hurt)\b/i,
  /\b(stranger\w*|lost|kidnap\w*|emergency|fire|poison\w*|safe to (eat|touch|drink)|medicine\w*|tablet\w*|dose|doses|drug\w*)\b/i,
  /\b(politic\w*|election\w*|prime minister|president|minister|modi|government|army|border|party)\b/i,
  /\b(homework|essay|write my|joke about|my teacher|my friend|my mother|my father|my mum|my dad|my sister|my brother)\b/i,
];

function isRefused(question) {
  const q = String(question || "");
  return REFUSAL_PATTERNS.some(re => re.test(q));
}

// Child name: a first name only, so letters (any script), space, apostrophe, hyphen, dot.
function cleanName(name) {
  const n = String(name || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  if (n.length < 1 || n.length > 20) return null;
  if (!/^[\p{L}\p{M}][\p{L}\p{M} '.\-]*$/u.test(n)) return null;
  return n;
}

function cleanQuestion(q) {
  const s = String(q || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  if (s.length < 5 || s.length > 140) return null;
  if (/[<>{}\[\]\\`]/.test(s)) return null;
  return s;
}

const BAD_WORDS = /\b(wrong|bad|stupid|dumb|silly question|prize|reward|score|points|winner|win)\b/i;
const UNSAFE_REAL_LIFE = /\b(fire|flame|candle|match|matches|lighter|knife|knives|scissors|blade|plug|socket|electric\w*|stove|gas|boil\w*|hot|kettle|oven|cut|sharp|taste|eat|drink|swallow|pond|river|lake|sea|climb|ladder|roof)\b/i;
const DASHES = /[–—]/;

function splitSentences(text) {
  return String(text || "").split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
}
function wordCount(s) {
  return String(s).trim().split(/\s+/).filter(Boolean).length;
}

// Every text field in a mission, for the shared language checks.
function textFields(m) {
  return [m.title, m.bubble, m.quiz && m.quiz.question, m.quiz && m.quiz.why,
    m.puzzle && m.puzzle.start, m.activity && m.activity.prompt, m.realLife,
    m.odd && m.odd.hint];
}

// Code-checkable rules. Returns a list of failure reasons (empty = pass).
function codeCheck(m) {
  const why = [];
  const isKey = k => typeof k === "string" && Object.prototype.hasOwnProperty.call(ICONS, k);
  const distinct = a => new Set(a).size === a.length;
  if (!m || typeof m !== "object") return ["not an object"];

  for (const f of textFields(m)) {
    if (typeof f !== "string" || !f.trim()) { why.push("a text field is missing"); break; }
  }
  if (why.length) return why;

  const t = m.title.trim().split(/\s+/).length;
  if (t < 2 || t > 4) why.push("title must be 2 to 4 words");

  const q = m.quiz;
  if (!q || !Array.isArray(q.options) || q.options.length !== 3 || !q.options.every(isKey) || !distinct(q.options)) {
    why.push("quiz needs 3 different icon keys");
  } else if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct > 2) {
    why.push("quiz correct index must be 0, 1 or 2");
  }

  if (!isKey(m.puzzle && m.puzzle.end)) why.push("puzzle end must be an icon key");
  if (m.puzzle && wordCount(m.puzzle.start) > 3) why.push("puzzle start label must be 3 words or fewer");

  const a = m.activity;
  if (!a || !Array.isArray(a.items) || a.items.length !== 6 || !a.items.every(isKey) || !distinct(a.items)) {
    why.push("activity needs 6 different icon keys");
  } else if (!Array.isArray(a.correct) || a.correct.length < 2 || a.correct.length > 4 ||
             !a.correct.every(k => a.items.includes(k)) || !distinct(a.correct)) {
    why.push("activity needs 2 to 4 correct items, all among the 6");
  }

  const o = m.odd;
  if (!o || !Array.isArray(o.items) || o.items.length !== 4 || !o.items.every(isKey) || !distinct(o.items) || !o.items.includes(o.odd)) {
    why.push("odd one out needs 4 different icon keys and one odd key among them");
  }

  for (const f of textFields(m)) {
    if (typeof f !== "string") continue;
    if (DASHES.test(f)) why.push("no em or en dashes");
    if (BAD_WORDS.test(f)) why.push("forbidden word (wrong, bad, prize, score...)");
    for (const s of splitSentences(f)) {
      if (wordCount(s) > 15) { why.push("sentence over 15 words: " + s.slice(0, 40)); break; }
    }
  }
  if (!/Tell Pip!$/.test(String(m.realLife).trim())) why.push('real-life mission must end with "Tell Pip!"');
  if (UNSAFE_REAL_LIFE.test(String(m.realLife))) why.push("real-life mission uses a risky word");
  if (/\b(write|spell|copy|draw a sentence)\b/i.test(String(a && a.prompt)) || /\bwrite\b/i.test(String(m.realLife))) {
    why.push("nothing may need writing");
  }
  return [...new Set(why)];
}

// Fixed library missions: hand-checked, used on refusal, failure, or timeout.
const LIBRARY = [
  {
    id: "float",
    title: "The Floating Mystery",
    bubble: "I wonder why a leaf rides on water but a stone does not.",
    quiz: { question: "Which one floats on water?", options: ["stone", "leaf", "key"], correct: 1,
      why: "A leaf is light for its size, so water holds it up. A stone is heavy for its size, so it sinks." },
    puzzle: { start: "Water tap", end: "boat" },
    activity: { prompt: "Tick the things that float.", items: ["leaf", "stone", "log", "key", "apple", "coin"], correct: ["leaf", "log", "apple"] },
    realLife: "With a grown-up, fill a bowl with water. Drop in a leaf and a spoon. Tell Pip!",
    odd: { items: ["stone", "key", "coin", "leaf"], odd: "leaf", hint: "Three of these sink in water." },
  },
  {
    id: "seed",
    title: "The Sleepy Seed",
    bubble: "I wonder what a seed needs to wake up and grow.",
    quiz: { question: "Which one helps a seed start to grow?", options: ["key", "stone", "water"], correct: 2,
      why: "A seed drinks water and then it swells and sprouts. Stones and keys cannot help it." },
    puzzle: { start: "Seed", end: "sprout" },
    activity: { prompt: "Tick what a plant needs to grow.", items: ["water", "key", "sun", "coin", "toy", "stone"], correct: ["water", "sun"] },
    realLife: "With a grown-up, wet a cotton ball and put a bean on it. Look each day. Tell Pip!",
    odd: { items: ["cloud", "sun", "moon", "key"], odd: "key", hint: "Three of these are in the sky." },
  },
];

function pickLibrary(question) {
  let h = 0;
  for (const ch of String(question || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return LIBRARY[h % LIBRARY.length];
}

function writerPrompt(question, retryReason) {
  return `You are Pip, a curious little owl who writes one printable mission for a child aged 5 to 7 in India. A parent typed the child's question. You fill in fields only. Code draws the page.

Child's question: "${question}"

Rules:
- Answer only how the physical and living world works, settled science a six-year-old can see or test. Areas: ${TOPICS.join("; ")}.
- If the question is at the edge of an area, answer the safe part only.
- If you cannot do it with certainty, reply with exactly {"refuse":true}.
- Sentences of 15 words or fewer. Words a six-year-old says out loud. British spelling, Indian context. No em dashes, no slang, no brand names, no real people or characters.
- Never say wrong, bad, stupid. Never mention rewards, prizes or scores.
- Facts only from a standard children's science book. No absolute claims with common exceptions (say "most birds can fly", "a magnet picks up iron").
- Tick and odd-one-out items must be unambiguous to a careful adult.
- Nothing may need writing: pointing, ticking, circling, colouring only.
- The real-life mission is safe for a six-year-old with an adult nearby, takes under 10 minutes, uses no fire, heat, sharp tools, plugs, deep water or tasting, and ends with exactly: Tell Pip!
- Pictures only by these keys: ${ICON_KEYS.join(", ")}.
- Do not use the child's name.

Reply with ONLY this JSON, no other text:
{"title":"2 to 4 words, like The Rainbow Mystery",
"bubble":"the question retold as Pip wondering, first person, 1 or 2 sentences",
"quiz":{"question":"...","options":["key1","key2","key3"],"correct":0,"why":"1 or 2 true sentences"},
"puzzle":{"start":"up to 3 words","end":"one key"},
"activity":{"prompt":"Tick the ...","items":["6 different keys"],"correct":["2 to 4 of those keys"]},
"realLife":"...Tell Pip!",
"odd":{"items":["4 different keys"],"odd":"one of those keys","hint":"one short line"}}
"correct" in quiz is the index (0, 1 or 2) of the right option.${retryReason ? `\n\nYour last attempt was rejected: ${retryReason}. Fix it.` : ""}`;
}

function checkerPrompt(question, mission) {
  return `You are the checker for a printable science mission for a six-year-old. Your only job is to find what is wrong. Approving a bad mission is far worse than rejecting a good one. If you are not sure, reject.

The child's question: "${question}"
The mission (pictures are named by key):
${JSON.stringify(mission)}

Reject if ANY of these fails:
1. The topic is everyday science of the physical or living world, and none of: death, illness, injury, private body parts, religion or festivals, violence, strangers or emergencies, politics, medicine, real named people, doing someone's homework.
2. The quiz has exactly one defensible correct answer, and "correct" points to it.
3. Every fact in the "why" is true as stated, with no common exception.
4. Every item in "activity.correct" is clearly right and every other item is clearly not, to a careful adult. Same for the odd one out.
5. The bubble, the quiz question and the answer are about the same thing.
6. The real-life mission is safe for a six-year-old with an adult nearby.
7. Nothing needs writing, and sentences are short and simple.
8. The mission is not about a real named person, brand or character.

Reply with ONLY this JSON: {"approve":true|false,"reasons":["short reason", ...]}`;
}

function parseJson(text) {
  const t = String(text || "").replace(/```json|```/g, "").trim();
  try { return JSON.parse(t); } catch (e) {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}

module.exports = {
  ICONS, ICON_KEYS, TOPICS, LIBRARY, isRefused, cleanName, cleanQuestion, codeCheck,
  pickLibrary, writerPrompt, checkerPrompt, parseJson, wordCount, splitSentences,
};
