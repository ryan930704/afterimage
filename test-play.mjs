/** Fairness / difficulty checks for Afterimage round generator (mirrors game.js). */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const SHAPES = ["circle", "triangle", "diamond", "plus"];

function makeRound(level, randf) {
  const rand = (n) => Math.floor(randf() * n);
  const pick = (arr) => arr[rand(arr.length)];
  const size = Math.min(6, 3 + Math.floor((level - 1) / 3));
  const n = size * size;
  const base = pick(SHAPES);
  let odd = pick(SHAPES);
  if (odd === base) odd = SHAPES[(SHAPES.indexOf(base) + 1) % SHAPES.length];
  const oddIndex = rand(n);
  const marks = Array.from({ length: n }, (_, i) => (i === oddIndex ? odd : base));
  const ghosts = Array(n).fill(null);
  ghosts[oddIndex] = { shape: odd, fake: false };
  const trueCount = Math.min(n - 1, 1 + Math.floor(level / 2));
  let placed = 0, guard = 0;
  while (placed < trueCount && guard++ < 80) {
    const i = rand(n);
    if (ghosts[i]) continue;
    ghosts[i] = { shape: marks[i], fake: false };
    placed++;
  }
  const fakeCount = level <= 2 ? 0 : Math.min(3, Math.floor((level - 1) / 2));
  let fakes = 0;
  for (let f = 0; f < fakeCount; f++) {
    let i = rand(n), g2 = 0;
    while ((i === oddIndex || (ghosts[i] && ghosts[i].fake)) && g2++ < 30) i = rand(n);
    if (i === oddIndex) continue;
    let fs = pick(SHAPES);
    if (level < 6 && fs === odd) fs = base;
    ghosts[i] = { shape: fs, fake: true };
    fakes++;
  }
  const oddMarks = marks.filter((m) => m === odd).length;
  return { size, n, oddIndex, odd, base, oddMarks, fakes, ghostOnOdd: !!(ghosts[oddIndex] && !ghosts[oddIndex].fake) };
}

let fails = 0;
function assert(cond, msg) {
  if (!cond) { console.error("FAIL", msg); fails++; }
  else console.log("ok", msg);
}

const rng = mulberry32(20261202);
for (let level = 1; level <= 15; level++) {
  const r = makeRound(level, rng);
  assert(r.odd !== r.base, `L${level} odd differs from base`);
  assert(r.oddMarks === 1, `L${level} exactly one odd mark (got ${r.oddMarks})`);
  assert(r.ghostOnOdd, `L${level} true afterimage on odd cell`);
  const expectSize = Math.min(6, 3 + Math.floor((level - 1) / 3));
  assert(r.size === expectSize, `L${level} size ${r.size} == ${expectSize}`);
  if (level <= 2) assert(r.fakes === 0, `L${level} no fake ghosts`);
}

// flash timing should stay human-readable
for (let round = 1; round <= 20; round++) {
  const flashMs = Math.max(260, 900 - (round - 1) * 38);
  if (round <= 3) assert(flashMs >= 800, `round ${round} flash ${flashMs} >= 800`);
  if (round >= 18) assert(flashMs === 260, `late flash floors at 260 (got ${flashMs})`);
}

if (fails) {
  console.error(fails, "failures");
  process.exit(1);
}
console.log("all playability checks passed");
