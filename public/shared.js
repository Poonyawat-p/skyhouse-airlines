export const AP = [
  ["LAX", "Los Angeles", 240, 298],
  ["MEX", "Mexico City", 314, 360],
  ["JFK", "New York", 413, 269],
  ["BOG", "Bogotá", 412, 418],
  ["GIG", "Rio de Janeiro", 532, 527],
  ["REK", "Reykjavik", 615, 145],
  ["LHR", "London", 700, 216],
  ["CAI", "Cairo", 821, 316],
  ["NBO", "Nairobi", 843, 441],
  ["JNB", "Johannesburg", 810, 540],
  ["LOS", "Lagos", 713, 411],
  ["DXB", "Dubai", 915, 336],
  ["DEL", "Delhi", 1000, 322],
  ["BKK", "Bangkok", 1091, 383],
  ["PEK", "Beijing", 1153, 272],
  ["TYO", "Tokyo", 1243, 291],
  ["SYD", "Sydney", 1288, 573],
  ["PER", "Perth", 1151, 565],
  ["ANC", "Anchorage", 117, 162],
  ["HNL", "Honolulu", 86, 352],
  ["SCL", "Santiago", 425, 571],
  ["GRL", "Nuuk", 499, 144],
  ["SVO", "Moscow", 846, 193],
  ["DRW", "Darwin", 1209, 485],
  ["AKL", "Auckland", 1380, 587],
  ["OVB", "Novosibirsk", 1022, 197],
  ["YKS", "Yakutsk", 1204, 158],
  ["PPT", "Tahiti", 118, 505],
].map(([c, n, x, y]) => ({ c, n, x, y }));

export const G = Object.fromEntries(AP.map((a) => [a.c, a]));

export const E = [
  ["LAX", "MEX"], ["LAX", "JFK"], ["MEX", "JFK"], ["MEX", "BOG"], ["JFK", "BOG"],
  ["JFK", "REK"], ["JFK", "LHR"], ["REK", "LHR"], ["LHR", "LOS"], ["LHR", "CAI"],
  ["LOS", "JNB"], ["CAI", "NBO"], ["CAI", "DXB"], ["NBO", "JNB"], ["NBO", "DXB"],
  ["BOG", "GIG"], ["GIG", "LOS"], ["GIG", "JNB"], ["DXB", "DEL"], ["DEL", "BKK"],
  ["DEL", "PEK"], ["BKK", "PEK"], ["BKK", "PER"], ["PEK", "TYO"], ["TYO", "SYD"],
  ["PER", "SYD"], ["JNB", "PER"], ["ANC", "LAX"], ["ANC", "HNL"], ["HNL", "PPT"],
  ["HNL", "LAX"], ["SCL", "GIG"], ["SCL", "BOG"], ["GRL", "REK"], ["GRL", "JFK"],
  ["SVO", "CAI"], ["SVO", "LHR"], ["DRW", "PER"], ["DRW", "SYD"], ["AKL", "SYD"],
  ["AKL", "TYO"], ["OVB", "DEL"], ["OVB", "PEK"], ["YKS", "PEK"], ["YKS", "TYO"],
  ["PPT", "HNL"], ["PPT", "LAX"],
  ["ANC", "YKS"], ["HNL", "TYO"], ["PPT", "AKL"],
];

export const WRAP_KEYS = new Set(["ANC-YKS", "YKS-ANC", "HNL-TYO", "TYO-HNL", "PPT-AKL", "AKL-PPT"]);
export function isWrap(a, b) {
  return WRAP_KEYS.has(`${a}-${b}`);
}

export const COL = ["#00b4d8", "#c02b28", "#68b06c", "#1f9d3a", "#d06bc4", "#4598ee"];
export const STARTS = ["HNL", "SVO", "SCL", "LOS", "GIG", "LHR"];
export const INITIAL_DESTS = ["MEX", "NBO"];

export const FARE = 100;
export const BIZ = 250;
export const MAXF = 100;
export const MAX_PAX = 50;
export const MAX_TK = 1;
export const DEFAULT_DUR = 360;
export const FLIGHT_MS = 1600;
export const CLASH_MS = 7000;
export const COOLDOWN_MS = 8000;
export const AUCTION_MS = 60000;
export const AUCTION_RESULT_MS = 5000;
export const SANTA_CLASH_MS = 10000;
export const SANTA_CLASH_TARGET = 100;
export const SANTA_INTERVAL_MIN_MS = 75000;
export const SANTA_INTERVAL_MAX_MS = 120000;

export const SESSIONS = [
  { id: "demo", label: "Demo", day: 0, isDemo: true, hasSkills: true, hasJet: true, hasXmas: true, prevSession: null },
  { id: "s1", label: "Session 1", day: 1, isDemo: false, hasSkills: false, hasJet: false, hasXmas: false, prevSession: null },
  { id: "s2", label: "Session 2", day: 1, isDemo: false, hasSkills: false, hasJet: false, hasXmas: false, prevSession: "s1" },
  { id: "s3", label: "Session 3", day: 2, isDemo: false, hasSkills: true, hasJet: false, hasXmas: true, prevSession: "s2" },
  { id: "s4", label: "Session 4", day: 2, isDemo: false, hasSkills: true, hasJet: false, hasXmas: true, prevSession: "s3" },
  { id: "s5", label: "Session 5", day: 3, isDemo: false, hasSkills: false, hasJet: true, hasXmas: false, prevSession: "s4" },
  { id: "s6", label: "Session 6", day: 3, isDemo: false, hasSkills: false, hasJet: false, hasXmas: false, prevSession: "s5" },
];

export const SESSION_MAP = Object.fromEntries(SESSIONS.map((s) => [s.id, s]));

export function getSessionMeta(id) {
  return SESSION_MAP[id] || SESSIONS[0];
}

export const SKILLS = {
  warp: {
    id: "warp",
    name: "Skywarp Express",
    icon: "⚡",
    desc: "Warp straight to a Target Landmark (0 fuel, 0 ticket) and deliver passengers immediately.",
  },
  hijack: {
    id: "hijack",
    name: "Skyjack Bomb",
    icon: "💣",
    desc: "Detonate at a shared airport or during a Clash to steal all rival passengers (up to max capacity).",
  },
  trap: {
    id: "trap",
    name: "Phantom Snare",
    icon: "🕸️",
    desc: "Hide an invisible trap at the Target Landmarks. The next rival to land loses 50% of passengers.",
  },
};

export const ROLES = {
  tk: { n: "Ticket table", lab: "tickets", amts: [1] },
  fuel: { n: "Fuel table", lab: "fuel", amts: [30] },
  cap: { n: "Upgrade table", lab: "max passengers", amts: [1] },
};

export const CAP_FLASH_MS = 500;
export const CAP_COLORS = [
  { id: 0, hex: "#ef4444", name: "Red" },
  { id: 1, hex: "#3b82f6", name: "Blue" },
  { id: 2, hex: "#22c55e", name: "Green" },
  { id: 3, hex: "#eab308", name: "Yellow" },
  { id: 4, hex: "#a855f7", name: "Purple" },
  { id: 5, hex: "#f97316", name: "Orange" },
];

export function calcFuelFromTimer(elapsedSec) {
  if (!Number.isFinite(elapsedSec) || elapsedSec < 0 || Math.round(elapsedSec * 100) > 500) {
    return 0;
  }
  return Math.max(0, Math.min(30, Math.round(elapsedSec * 6)));
}

export function nb(c) {
  return E.filter((e) => e[0] === c || e[1] === c).map((e) => (e[0] === c ? e[1] : e[0]));
}

export function cost(a, b) {
  const dxRaw = Math.abs(G[a].x - G[b].x);
  const dx = isWrap(a, b) ? 1400 - dxRaw : dxRaw;
  return Math.max(5, Math.round(Math.hypot(dx, G[a].y - G[b].y) / 14));
}

export function wrapPair(a, b) {
  const p = G[a];
  const q = G[b];
  if (!isWrap(a, b)) return { p, q };
  // Shift the destination across the 1400px seam along the shortest Pacific path
  const qx = q.x < p.x ? q.x + 1400 : q.x - 1400;
  return { p, q: { x: qx, y: q.y } };
}

export function ctrl(a, b) {
  const { p, q } = wrapPair(a, b);
  return {
    x: (p.x + q.x) / 2 - (q.y - p.y) * 0.14,
    y: (p.y + q.y) / 2 + (q.x - p.x) * 0.14,
  };
}

export function bez(a, b, t) {
  const { p, q } = wrapPair(a, b);
  const c = ctrl(a, b);
  const u = 1 - t;
  const x = u * u * p.x + 2 * u * t * c.x + t * t * q.x;
  const y = u * u * p.y + 2 * u * t * c.y + t * t * q.y;
  return {
    x: isWrap(a, b) ? ((x % 1400) + 1400) % 1400 : x,
    y,
    h:
      (Math.atan2(
        2 * u * (c.y - p.y) + 2 * t * (q.y - c.y),
        2 * u * (c.x - p.x) + 2 * t * (q.x - c.x)
      ) *
        180) /
      Math.PI,
  };
}

export function fl(a, b, t) {
  const forward = E.some((e) => e[0] === a && e[1] === b);
  if (forward) return bez(a, b, t);
  const r = bez(b, a, 1 - t);
  return { x: r.x, y: r.y, h: r.h + 180 };
}
