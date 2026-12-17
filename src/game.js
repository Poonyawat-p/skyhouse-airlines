import {
  AP,
  AUCTION_MS,
  AUCTION_RESULT_MS,
  BIZ,
  CLASH_MS,
  COL,
  COOLDOWN_MS,
  DEFAULT_DUR,
  FARE,
  FLIGHT_MS,
  G,
  INITIAL_DESTS,
  MAXF,
  MAX_PAX,
  MAX_TK,
  SANTA_CLASH_MS,
  SANTA_CLASH_TARGET,
  SANTA_INTERVAL_MAX_MS,
  SANTA_INTERVAL_MIN_MS,
  SKILLS,
  STARTS,
  cost,
  getSessionMeta,
  nb,
} from "../public/shared.js";

const FX_TTL_MS = 6000;

const CODES = AP.map((a) => a.c);
const DIST_FUEL = {};
const DIST_HOP = {};
for (const s of CODES) {
  DIST_FUEL[s] = {};
  DIST_HOP[s] = {};
  for (const t of CODES) {
    DIST_FUEL[s][t] = Infinity;
    DIST_HOP[s][t] = Infinity;
  }
  DIST_FUEL[s][s] = 0;
  DIST_HOP[s][s] = 0;
  const pq = [[0, s]];
  while (pq.length) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u] = pq.shift();
    if (d > DIST_FUEL[s][u]) continue;
    for (const v of nb(u)) {
      const nf = d + cost(u, v);
      if (nf < DIST_FUEL[s][v]) {
        DIST_FUEL[s][v] = nf;
        pq.push([nf, v]);
      }
    }
  }
  const q = [s];
  while (q.length) {
    const u = q.shift();
    for (const v of nb(u)) {
      if (DIST_HOP[s][u] + 1 < DIST_HOP[s][v]) {
        DIST_HOP[s][v] = DIST_HOP[s][u] + 1;
        q.push(v);
      }
    }
  }
}

export function getDests(S) {
  if (Array.isArray(S?.dests) && S.dests.length) return S.dests;
  return S?.dest ? [S.dest] : [];
}

function isDest(S, code) {
  return getDests(S).includes(code);
}

function pushFx(S, fx, now) {
  if (!Array.isArray(S.fx)) S.fx = [];
  S.fx = S.fx.filter((f) => now - f.ts < FX_TTL_MS);
  S.fx.push({ id: `${S.v}-${fx.type}-${fx.house}-${now}`, ts: now, ...fx });
  if (S.fx.length > 6) S.fx.shift();
}

function pickFairDests(S, rng = Math.random) {
  const prev = new Set(getDests(S));
  const occupied = new Set(S.houses.map((h) => (h.fly ? h.fly.to : h.at)));
  const pool = CODES.filter((c) => !prev.has(c) && !occupied.has(c));
  const candidates = pool.length >= 2 ? pool : CODES.filter((c) => !prev.has(c));
  const scored = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const d1 = candidates[i];
      const d2 = candidates[j];
      if (DIST_HOP[d1][d2] < 3) continue;
      const fuels = S.houses.map((h) => {
        const pos = h.fly ? h.fly.to : h.at;
        return Math.min(DIST_FUEL[pos][d1], DIST_FUEL[pos][d2]);
      });
      const spread = Math.max(...fuels) - Math.min(...fuels);
      const near1 = S.houses.filter((h) => {
        const pos = h.fly ? h.fly.to : h.at;
        return DIST_FUEL[pos][d1] <= DIST_FUEL[pos][d2];
      }).length;
      const balance = Math.abs(near1 - (S.houses.length - near1));
      scored.push({ pair: [d1, d2], score: spread * 10 + balance * 4 });
    }
  }
  if (scored.length === 0) {
    const a = candidates[0] || CODES[0];
    const b = candidates[1] || CODES[1];
    return [a, b];
  }
  scored.sort((a, b) => a.score - b.score);
  const top = scored.slice(0, Math.min(3, scored.length));
  return top[Math.floor(rng() * top.length)].pair;
}

function houseMaxPax(h) {
  if (h?.jet) return Infinity;
  const cap = Number(h?.maxPax);
  return Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : MAX_PAX;
}

function roomLeft(h) {
  if (h?.jet) return Infinity;
  return Math.max(0, houseMaxPax(h) - h.pax);
}

function say(S, msg) {
  S.log.unshift(msg);
  if (S.log.length > 8) S.log.length = 8;
}

function parkedAt(S, code) {
  return S.houses.filter((h) => !h.fly && h.at === code);
}

export function extractCarryHouses(S) {
  return S.houses.map((h) => ({
    id: h.id,
    money: Number(h.money) || 0,
    fuel: Math.max(0, Math.min(MAXF, Math.round(Number(h.fuel) || 0))),
  }));
}

export function normalizeState(S) {
  if (!S) return S;
  if (!S.sessionId) S.sessionId = "demo";
  if (S.trap === undefined) S.trap = null;
  if (!Array.isArray(S.clashes)) S.clashes = S.clash ? [S.clash] : [];
  delete S.clash;
  if (S.skillEvent === undefined) S.skillEvent = null;
  if (S.auction === undefined) S.auction = null;
  if (S.santaClash === undefined) S.santaClash = null;
  if (!S.santaCfg || typeof S.santaCfg !== "object") {
    S.santaCfg = { enabled: true, target: SANTA_CLASH_TARGET, durSec: Math.round(SANTA_CLASH_MS / 1000) };
  } else {
    S.santaCfg.enabled = S.santaCfg.enabled !== false;
    S.santaCfg.target = Math.max(10, Math.min(300, Math.floor(Number(S.santaCfg.target) || SANTA_CLASH_TARGET)));
    S.santaCfg.durSec = Math.max(5, Math.min(30, Math.floor(Number(S.santaCfg.durSec) || 10)));
  }
  if (S.nextSantaAt === undefined) S.nextSantaAt = null;
  if (S.lastSantaHouse === undefined) S.lastSantaHouse = null;
  if (!Array.isArray(S.fx)) S.fx = [];
  if (!Array.isArray(S.dests) || S.dests.length === 0) {
    S.dests = S.dest ? [S.dest] : [...INITIAL_DESTS];
  }
  S.dest = S.dests[0] || "";
  if (!Number.isFinite(Number(S.rateScale)) || S.rateScale <= 0) S.rateScale = 1;
  if (!Number.isFinite(Number(S.maxWait)) || S.maxWait < 0) S.maxWait = 0;
  if (!S.audioCfg || typeof S.audioCfg !== "object") {
    S.audioCfg = { muted: false, volume: 0.8 };
  } else {
    S.audioCfg.muted = Boolean(S.audioCfg.muted);
    const vol = Number(S.audioCfg.volume);
    S.audioCfg.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, Math.round(vol * 100) / 100)) : 0.8;
  }
  S.lastRound = Boolean(S.lastRound);
  S.ended = Boolean(S.ended);
  if (!S.lbReveal || typeof S.lbReveal !== "object") {
    S.lbReveal = { mode: "idle", count: 0, ts: 0 };
  } else {
    const mode = ["idle", "auto", "step"].includes(S.lbReveal.mode) ? S.lbReveal.mode : "idle";
    const maxN = Array.isArray(S.houses) ? S.houses.length : COL.length;
    const count = Math.max(0, Math.min(maxN, Math.floor(Number(S.lbReveal.count) || 0)));
    const ts = Number(S.lbReveal.ts) || 0;
    S.lbReveal = { mode, count, ts };
  }
  if (Array.isArray(S.houses)) {
    for (let i = 0; i < S.houses.length; i++) {
      const h = S.houses[i];
      if (!Array.isArray(h.skills)) h.skills = [];
      h.col = COL[i] || h.col;
      h.jet = Boolean(h.jet);
      const rawCap = Number(h.maxPax);
      h.maxPax = Number.isFinite(rawCap) && rawCap >= 1 ? Math.floor(rawCap) : MAX_PAX;
      h.biz = Math.max(0, Math.floor(Number(h.biz) || 0));
    }
  }
  return S;
}

export function createInitialState(now = Date.now(), rng = Math.random, opts = {}) {
  const { sessionId = "demo", carryHouses = null } = opts;
  const pool = {};
  const rate = {};
  for (const a of AP) {
    pool[a.c] = 0;
    rate[a.c] = 2 + Math.floor(rng() * 7);
  }
  const houses = COL.map((col, id) => {
    const carry = Array.isArray(carryHouses) ? carryHouses[id] : null;
    const fuel =
      carry && Number.isFinite(Number(carry.fuel))
        ? Math.max(0, Math.min(MAXF, Math.round(Number(carry.fuel))))
        : 80;
    const money = carry && Number.isFinite(Number(carry.money)) ? Number(carry.money) : 0;
    return {
      id,
      name: `House ${id + 1}`,
      col,
      at: STARTS[id],
      prev: "",
      fuel,
      tk: 0,
      maxPax: MAX_PAX,
      biz: 0,
      pax: 0,
      money,
      fly: null,
      hd: 0,
      picked: false,
      fresh: false,
      nb: 0,
      jet: false,
      skills: [],
    };
  });

  const S = {
    sessionId,
    v: 1,
    started: false,
    countdownEnd: null,
    dur: DEFAULT_DUR,
    rateScale: 1,
    maxWait: 0,
    paused: false,
    pausedAt: null,
    lastRound: false,
    ended: false,
    lbReveal: { mode: "idle", count: 0, ts: 0 },
    lastTick: now,
    t0: now,
    dest: INITIAL_DESTS[0],
    dests: [...INITIAL_DESTS],
    clashes: [],
    trap: null,
    fx: [],
    skillEvent: null,
    auction: null,
    santaClash: null,
    santaCfg: { enabled: true, target: SANTA_CLASH_TARGET, durSec: Math.round(SANTA_CLASH_MS / 1000) },
    audioCfg: { muted: false, volume: 0.8 },
    nextSantaAt: null,
    lastSantaHouse: null,
    pool,
    rate,
    houses,
    log: [],
  };
  say(S, `Destinations: ${S.dests.map((c) => G[c]?.n || c).join(" & ")}`);
  return S;
}

export function newMission(S, now = Date.now(), rng = Math.random) {
  S.dests = pickFairDests(S, rng);
  S.dest = S.dests[0] || "";
  S.t0 = now;
  S.trap = null;
  S.lastRound = false;
  S.ended = false;
  S.clashes = S.clashes.filter((c) => !isDest(S, c.at));
  if (S.santaClash && isDest(S, S.santaClash.at)) S.santaClash = null;

  for (const h of S.houses) {
    if (!h.fly) {
      h.fresh = false;
      if (h.pax > 0) {
        S.pool[h.at] += h.pax;
        h.nb = now + COOLDOWN_MS;
        say(S, `${h.name}: ${h.pax} passengers left at ${h.at}`);
        h.pax = 0;
      }
    }
  }
  say(S, `New destinations: ${S.dests.map((c) => G[c]?.n || c).join(" & ")}`);
  S.v++;
}

function triggerTrap(S, h, now = Date.now()) {
  const trapHits =
    S.trap &&
    S.trap.by !== h.id &&
    h.pax > 0 &&
    (Array.isArray(S.trap.ats) ? S.trap.ats.includes(h.at) : S.trap.at === h.at);
  if (!trapHits) return;
  const trapBy = S.trap.by;
  const remaining = Math.floor(h.pax / 2);
  const lost = h.pax - remaining;
  h.pax = remaining;
  S.trap = null;
  say(S, `🕸️ ${h.name} hit a hidden trap at ${h.at}! Lost ${lost} passengers`);
  pushFx(S, { type: "trap", at: h.at, house: h.id, by: trapBy, lost }, now);
}

function settleDestinationArrival(S, h, now = Date.now()) {
  if (!isDest(S, h.at)) return;
  if (h.pax > 0) {
    const bizCount = Math.min(h.pax, Math.max(0, Math.floor(Number(h.biz) || 0)));
    const pay = bizCount * BIZ + (h.pax - bizCount) * FARE;
    h.money += pay;
    say(S, `${h.name} landed at ${h.at} with ${h.pax} passengers: +$${pay}`);
    h.pax = 0;
  }
}

function arrive(S, h, now = Date.now()) {
  const f = h.fly;
  h.at = f.to;
  h.fly = null;
  h.picked = false;
  h.fresh = true;

  triggerTrap(S, h, now);
  settleDestinationArrival(S, h, now);
}

function resolveClash(S, c) {
  if (!c) return;
  const ids = Object.keys(c.taps);
  const tot = ids.reduce((sum, id) => sum + c.taps[id], 0) || 1;
  const avail = Math.floor(S.pool[c.at]);

  for (const id of ids) {
    const h = S.houses[Number(id)];
    const share = Math.floor((avail * c.taps[id]) / tot);
    const n = Math.min(share, roomLeft(h));
    h.pax += n;
    h.picked = true;
    S.pool[c.at] -= n;
    say(S, `${h.name} won ${n} passengers at ${c.at}`);
  }
  const idx = S.clashes.indexOf(c);
  if (idx !== -1) S.clashes.splice(idx, 1);
}

function resolveAuction(S, now = Date.now()) {
  const au = S.auction;
  if (!au || au.result) return;
  const entries = Object.entries(au.bids || {})
    .map(([id, b]) => ({ id: Number(id), amount: Number(b?.amount) || 0, ts: Number(b?.ts) || 0 }))
    .filter((e) => e.amount > 0 && S.houses[e.id])
    .sort((a, b) => b.amount - a.amount || a.ts - b.ts);

  const def = SKILLS[au.skill];
  if (entries.length > 0) {
    const win = entries[0];
    const h = S.houses[win.id];
    const paid = Math.min(h.money, win.amount);
    h.money -= paid;
    if (!Array.isArray(h.skills)) h.skills = [];
    if (!h.skills.includes(au.skill)) h.skills.push(au.skill);
    au.result = { winner: win.id, amount: paid, endedAt: now };
    S.skillEvent = {
      skill: au.skill,
      house: win.id,
      source: "auction",
      amount: paid,
      text: `${h.name} won ${def?.name || au.skill} for $${paid}!`,
      expiresAt: now + AUCTION_RESULT_MS,
    };
    say(S, `🔨 ${h.name} won ${def?.icon || ""} ${def?.name || au.skill} for $${paid}!`);
    pushFx(S, { type: "auction", skill: au.skill, house: win.id, amount: paid }, now);
  } else {
    au.result = { winner: null, amount: 0, endedAt: now };
    say(S, `🔨 Auction for ${def?.name || au.skill} ended with no bids`);
  }
}

function advanceAuction(S, now) {
  if (S.paused) return false;
  let changed = false;
  if (S.auction) {
    if (!S.auction.result && now >= S.auction.end) {
      resolveAuction(S, now);
      changed = true;
    } else if (S.auction.result && now - S.auction.result.endedAt >= AUCTION_RESULT_MS) {
      S.auction = null;
      changed = true;
    }
  }
  if (S.skillEvent?.expiresAt && now >= S.skillEvent.expiresAt) {
    S.skillEvent = null;
    changed = true;
  }
  return changed;
}

const SANTA_WEIGHTS = [40, 25, 18, 9, 5, 3];

function scheduleNextSantaAt(now, rng = Math.random) {
  return now + SANTA_INTERVAL_MIN_MS + Math.floor(rng() * (SANTA_INTERVAL_MAX_MS - SANTA_INTERVAL_MIN_MS));
}

export function pickSantaTarget(S, rng = Math.random) {
  const ranked = [...S.houses].sort((a, b) => b.money - a.money || a.id - b.id);
  const rankIdxById = Object.fromEntries(ranked.map((h, idx) => [h.id, idx]));

  const eligible = S.houses.filter(
    (h) =>
      !h.fly &&
      !isDest(S, h.at) &&
      h.pax > 0 &&
      !S.clashes.some((c) => c.taps[h.id] !== undefined)
  );
  if (eligible.length === 0) return null;

  const pool =
    eligible.length > 1 && S.lastSantaHouse !== null
      ? eligible.filter((h) => h.id !== S.lastSantaHouse)
      : eligible;

  const weighted = pool
    .map((h) => ({
      h,
      w: SANTA_WEIGHTS[rankIdxById[h.id]] ?? 3,
    }))
    .sort((a, b) => b.w - a.w);
  const totalW = weighted.reduce((sum, x) => sum + x.w, 0);
  let r = rng() * totalW;
  for (const item of weighted) {
    r -= item.w;
    if (r <= 0) return item.h;
  }
  return weighted[weighted.length - 1].h;
}

function startSantaClashForHouse(S, h, now) {
  const target = Math.max(10, Math.min(300, Math.floor(Number(S.santaCfg?.target) || SANTA_CLASH_TARGET)));
  const durSec = Math.max(5, Math.min(30, Math.floor(Number(S.santaCfg?.durSec) || 10)));
  S.santaClash = {
    id: now,
    house: h.id,
    at: h.at,
    taps: 0,
    target,
    end: now + durSec * 1000,
  };
  S.lastSantaHouse = h.id;
  say(S, `🎅 SANTA CLASH at ${G[h.at].n}! ${h.name} must tap ${target}x in ${durSec}s!`);
}

function resolveSantaClash(S, now, rng = Math.random) {
  const sc = S.santaClash;
  if (!sc) return;
  const h = S.houses[sc.house];
  if (h) {
    if (sc.taps >= sc.target) {
      say(S, `🎅🛡️ ${h.name} defended Santa's Clash (${sc.taps}/${sc.target})! Passengers safe!`);
      pushFx(S, { type: "santa-win", house: h.id, at: sc.at, taps: sc.taps, target: sc.target }, now);
    } else {
      const remaining = Math.floor(h.pax / 2);
      const lost = h.pax - remaining;
      h.pax = remaining;
      say(S, `🎅💨 ${h.name} failed Santa's Clash (${sc.taps}/${sc.target}) at ${sc.at} — lost ${lost} passengers!`);
      pushFx(S, { type: "santa-lose", house: h.id, at: sc.at, lost, taps: sc.taps, target: sc.target }, now);
    }
  }
  S.santaClash = null;
  S.nextSantaAt = scheduleNextSantaAt(now, rng);
}

export function advanceGame(S, now = Date.now(), rng = Math.random) {
  if (!S.started) {
    let changed = false;
    if (S.countdownEnd && now >= S.countdownEnd) {
      S.started = true;
      S.countdownEnd = null;
      S.paused = false;
      S.pausedAt = null;
      S.t0 = now;
      S.lastTick = now;
      if (getSessionMeta(S.sessionId).hasXmas && S.santaCfg?.enabled) {
        S.nextSantaAt = scheduleNextSantaAt(now, rng);
      }
      say(S, `Game started! Fly to ${getDests(S).map((c) => G[c]?.n || c).join(" & ")}`);
      changed = true;
    }
    if (advanceAuction(S, now)) changed = true;
    if (changed) S.v++;
    return changed;
  }
  if (S.paused) return false;

  let changed = advanceAuction(S, now);
  const dt = Math.max(0, (now - S.lastTick) / 1000);
  if (dt > 0) {
    const scale = Number.isFinite(Number(S.rateScale)) && S.rateScale > 0 ? S.rateScale : 1;
    const maxW = Number.isFinite(Number(S.maxWait)) && S.maxWait > 0 ? S.maxWait : 0;
    for (const a of AP) {
      const add = (S.rate[a.c] * scale / 60) * dt;
      if (maxW > 0) {
        if (S.pool[a.c] < maxW) S.pool[a.c] = Math.min(maxW, S.pool[a.c] + add);
      } else {
        S.pool[a.c] += add;
      }
    }
    S.lastTick = now;
    changed = true;
  }

  for (const h of S.houses) {
    if (h.fly && now >= h.fly.t1) {
      arrive(S, h, now);
      changed = true;
    }
  }

  // Single parked plane auto-boards once upon landing (after cooldown if any). Attack Jets never board from airports.
  for (const h of S.houses) {
    if (
      !h.fly &&
      !h.jet &&
      !isDest(S, h.at) &&
      now >= (h.nb || 0) &&
      !h.picked &&
      parkedAt(S, h.at).length === 1
    ) {
      const room = roomLeft(h);
      const k = Math.min(Math.floor(S.pool[h.at]), room);
      if (k > 0) {
        S.pool[h.at] -= k;
        h.pax += k;
      }
      h.picked = true;
      h.fresh = false;
      changed = true;
    }
  }

  // Resolve any finished clashes first, then start or join clashes per airport.
  for (const c of [...S.clashes]) {
    if (now >= c.end) {
      resolveClash(S, c);
      changed = true;
    }
  }

  const seen = {};
  for (const h of S.houses) {
    if (!h.fly && !isDest(S, h.at)) {
      (seen[h.at] = seen[h.at] || []).push(h);
    }
  }
  for (const [code, planes] of Object.entries(seen)) {
    const existing = S.clashes.find((c) => c.at === code);
    if (existing) {
      const joiningJets = planes.filter((x) => existing.taps[x.id] === undefined && x.jet);
      if (joiningJets.length === 1) {
        const jet = joiningJets[0];
        const take = Math.max(0, Math.floor(S.pool[code]));
        jet.pax += take;
        S.pool[code] -= take;
        const victims = Object.keys(existing.taps).map(Number);
        for (const x of planes) {
          x.fresh = false;
          x.picked = true;
        }
        const idx = S.clashes.indexOf(existing);
        if (idx !== -1) S.clashes.splice(idx, 1);
        say(S, `🛩️ ${jet.name}'s Attack Jet intercepted the clash at ${G[code].n} and stole ${take} passengers!`);
        pushFx(S, { type: "jet-steal", at: code, house: jet.id, victims, take }, now);
        changed = true;
        continue;
      }
      for (const x of planes) {
        if (existing.taps[x.id] === undefined) {
          S.pool[code] += x.pax;
          x.pax = 0;
          x.fresh = false;
          existing.taps[x.id] = 0;
          existing.end = Math.max(existing.end, now + 3000);
          say(S, `${x.name} joined the CLASH at ${G[code].n}!`);
          changed = true;
        }
      }
    } else if (planes.length > 1 && planes.some((x) => x.fresh)) {
      const jets = planes.filter((x) => x.jet);
      if (jets.length === 1) {
        const jet = jets[0];
        let stolen = 0;
        const victims = [];
        for (const x of planes) {
          x.fresh = false;
          x.picked = true;
          if (x.id !== jet.id) {
            victims.push(x.id);
            stolen += x.pax;
            x.pax = 0;
          }
        }
        jet.pax += stolen;
        say(S, `🛩️ ${jet.name}'s Attack Jet raided ${G[code].n} and stole ${stolen} passengers!`);
        pushFx(S, { type: "jet-steal", at: code, house: jet.id, victims, take: stolen }, now);
        changed = true;
        continue;
      }
      for (const x of planes) {
        S.pool[code] += x.pax;
        x.pax = 0;
        x.fresh = false;
      }
      S.clashes.push({
        at: code,
        taps: Object.fromEntries(planes.map((x) => [x.id, 0])),
        end: now + CLASH_MS,
      });
      say(S, `CLASH at ${G[code].n}!`);
      changed = true;
    }
  }

  if (S.santaClash) {
    if (S.santaClash.taps >= S.santaClash.target || now >= S.santaClash.end) {
      resolveSantaClash(S, now, rng);
      changed = true;
    }
  } else if (getSessionMeta(S.sessionId).hasXmas && S.santaCfg?.enabled) {
    if (S.nextSantaAt === null) {
      S.nextSantaAt = scheduleNextSantaAt(now, rng);
    } else if (now >= S.nextSantaAt) {
      const elapsed = (now - S.t0) / 1000;
      const tl = Math.max(0, S.dur - elapsed);
      if (elapsed >= 15 && tl >= 15) {
        const target = pickSantaTarget(S, rng);
        if (target) {
          startSantaClashForHouse(S, target, now);
          changed = true;
        } else {
          S.nextSantaAt = now + 15000;
        }
      } else {
        S.nextSantaAt = now + 15000;
      }
    }
  }

  if (now - S.t0 >= S.dur * 1000) {
    if (S.lastRound) {
      S.paused = true;
      S.pausedAt = S.t0 + S.dur * 1000;
      S.ended = true;
      say(S, "Final Round ended! Time's up!");
    } else {
      newMission(S, now, rng);
    }
    changed = true;
  }

  if (changed) S.v++;
  return changed;
}

function grantResource(S, houseId, kind, amount) {
  const h = S.houses[houseId];
  const n = Math.max(1, Math.min(50, Math.floor(Number(amount) || 0)));
  if (!h || !n) return { ok: false, error: "Invalid house or amount" };

  if (kind === "tk") {
    if (h.tk >= MAX_TK) return { ok: false, error: `${h.name} already has max ${MAX_TK} ticket` };
    h.tk = Math.min(MAX_TK, h.tk + n);
  }
  else if (kind === "fuel") h.fuel = Math.min(MAXF, h.fuel + n);
  else if (kind === "cap") h.maxPax = houseMaxPax(h) + n;
  else return { ok: false, error: "Invalid reward kind" };

  const label = kind === "tk" ? "tickets" : kind === "fuel" ? "fuel" : "max passengers";
  const msg = `${h.name} received +${n} ${label}`;
  say(S, msg);
  S.v++;
  return { ok: true, ack: msg };
}

function flyHouse(S, houseId, to, now) {
  const h = S.houses[houseId];
  if (!h || typeof to !== "string" || !G[to]) return { ok: false, error: "Invalid route" };
  if (h.fly || h.tk < 1 || !nb(h.at).includes(to)) {
    return { ok: false, error: "Cannot fly to that airport" };
  }
  if (S.clashes.some((c) => c.taps[houseId] !== undefined) || (S.santaClash && S.santaClash.house === houseId)) {
    return { ok: false, error: "Cannot fly during a clash" };
  }
  const c = cost(h.at, to);
  if (h.fuel < c) {
    return { ok: false, error: `Not enough fuel (need ${c}, have ${Math.round(h.fuel)})` };
  }
  h.prev = h.at;
  h.tk--;
  h.fuel -= c;
  h.hd = 0;
  h.fly = { from: h.at, to, t0: now, t1: now + FLIGHT_MS };
  S.v++;
  return { ok: true };
}

function consumeSkill(h, skillId) {
  const idx = h.skills.indexOf(skillId);
  if (idx === -1) return false;
  h.skills.splice(idx, 1);
  return true;
}

function useHouseSkill(S, houseId, skillId, now = Date.now(), extra = {}) {
  if (!getSessionMeta(S.sessionId).hasSkills) {
    return { ok: false, error: "Skills are only available in Session 3 & 4 (or Demo)" };
  }
  const h = S.houses[houseId];
  const def = SKILLS[skillId];
  if (!h || !def) return { ok: false, error: "Invalid house or skill" };
  if (!Array.isArray(h.skills) || !h.skills.includes(skillId)) {
    return { ok: false, error: "Skill not available" };
  }

  const dests = getDests(S);

  if (skillId === "warp") {
    if (h.fly) return { ok: false, error: "Cannot warp while in flight" };
    if (!dests.length || isDest(S, h.at)) return { ok: false, error: "Already at a Target Landmark" };
    const from = h.at;
    const target = [...dests].sort(
      (a, b) => (DIST_FUEL[from]?.[a] ?? 999) - (DIST_FUEL[from]?.[b] ?? 999)
    )[0];
    consumeSkill(h, skillId);
    h.at = target;
    h.prev = "";
    h.picked = false;
    h.fresh = true;
    say(S, `⚡ ${h.name} activated ${def.name} directly to ${target}!`);
    pushFx(S, { type: "warp", from, to: target, house: h.id }, now);
    triggerTrap(S, h, now);
    settleDestinationArrival(S, h, now);
    S.v++;
    return { ok: true, ack: `⚡ Warped to ${G[target]?.n || target}` };
  }

  if (skillId === "hijack") {
    const clashIdx = S.clashes.findIndex((c) => c.taps[h.id] !== undefined);
    if (clashIdx !== -1) {
      const c = S.clashes[clashIdx];
      const at = c.at;
      const victims = Object.keys(c.taps).map(Number).filter((id) => id !== h.id);
      const room = roomLeft(h);
      const take = Math.min(Math.floor(S.pool[at]), room);
      h.pax += take;
      h.picked = true;
      S.pool[at] -= take;
      S.clashes.splice(clashIdx, 1);
      consumeSkill(h, skillId);
      say(S, `💣 ${h.name} detonated ${def.name} at ${at} and took ${take} passengers!`);
      pushFx(S, { type: "hijack", at, house: h.id, take, victims }, now);
      S.v++;
      return { ok: true, ack: `💣 Stole ${take} passengers at ${at}` };
    }
    if (!h.fly && !isDest(S, h.at)) {
      const rivals = parkedAt(S, h.at).filter((x) => x.id !== h.id);
      if (rivals.length > 0) {
        const victims = rivals.map((r) => r.id);
        for (const r of rivals) {
          S.pool[h.at] += r.pax;
          r.pax = 0;
          r.picked = true;
        }
        const room = roomLeft(h);
        const take = Math.min(Math.floor(S.pool[h.at]), room);
        h.pax += take;
        h.picked = true;
        S.pool[h.at] -= take;
        consumeSkill(h, skillId);
        say(S, `💣 ${h.name} detonated ${def.name} at ${h.at} and took ${take} passengers!`);
        pushFx(S, { type: "hijack", at: h.at, house: h.id, take, victims }, now);
        S.v++;
        return { ok: true, ack: `💣 Stole ${take} passengers at ${h.at}` };
      }
    }
    return { ok: false, error: "Need another plane at the same airport or an active clash" };
  }

  if (skillId === "trap") {
    const targetAt = typeof extra.at === "string" && G[extra.at] ? extra.at : null;
    if (S.trap && S.trap.by === h.id) {
      return { ok: false, error: "Your trap is already armed" };
    }
    if (targetAt) {
      S.trap = { at: targetAt, by: h.id };
      consumeSkill(h, skillId);
      S.v++;
      return { ok: true, ack: `🕸️ ${def.name} armed secretly at ${G[targetAt].n} (${targetAt})` };
    }
    if (!dests.length) return { ok: false, error: "Choose an airport to place the trap" };
    S.trap = { ats: [...dests], by: h.id };
    consumeSkill(h, skillId);
    S.v++;
    return { ok: true, ack: `🕸️ ${def.name} armed secretly at ${dests.map((c) => G[c]?.n || c).join(" & ")}` };
  }

  return { ok: false, error: "Unknown skill" };
}

export function applyAction(S, role, msg, now = Date.now(), rng = Math.random) {
  if (!msg || typeof msg.type !== "string") return { ok: false, error: "Bad message" };
  const houseId = Number(msg.house);

  if (
    !S.started &&
    ![
      "start",
      "reset",
      "setDur",
      "setBiz",
      "setMaxPax",
      "setSpawn",
      "setLastRound",
      "setLeaderboard",
      "newMission",
      "grant",
      "grantSkill",
      "revokeSkill",
      "setJet",
      "setSantaCfg",
      "skillEvent",
      "startAuction",
      "endAuction",
      "cancelAuction",
      "bid",
    ].includes(msg.type)
  ) {
    return { ok: false, error: "Game has not started yet" };
  }

  if (
    S.paused &&
    ![
      "resume",
      "reset",
      "setDur",
      "setBiz",
      "setMaxPax",
      "setSpawn",
      "setLastRound",
      "setLeaderboard",
      "newMission",
      "skillEvent",
      "startAuction",
      "endAuction",
      "cancelAuction",
      "revokeSkill",
      "setJet",
      "setSantaCfg",
      "setAudio",
      "testAudio",
    ].includes(msg.type)
  ) {
    return { ok: false, error: "Game is paused" };
  }

  if (msg.type === "fly") {
    if (role !== "team" && role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    return flyHouse(S, houseId, msg.to, now);
  }

  if (msg.type === "tap") {
    if (role !== "team" && role !== "host") return { ok: false, error: "Unauthorized" };
    if (S.santaClash && S.santaClash.house === houseId) {
      S.santaClash.taps++;
      if (S.santaClash.taps >= S.santaClash.target) {
        resolveSantaClash(S, now, rng);
      }
      S.v++;
      return { ok: true };
    }
    const clash = S.clashes.find((c) => c.taps[houseId] !== undefined);
    if (!clash) {
      return { ok: false, error: "No active clash for house" };
    }
    clash.taps[houseId]++;
    S.v++;
    return { ok: true };
  }

  if (msg.type === "useSkill") {
    if (role !== "team" && role !== "host" && role !== "staff") return { ok: false, error: "Unauthorized" };
    return useHouseSkill(S, houseId, msg.skill, now, { at: msg.at });
  }

  if (msg.type === "bid") {
    if (role !== "team" && role !== "host" && role !== "staff") return { ok: false, error: "Unauthorized" };
    if (!S.auction || S.auction.result) return { ok: false, error: "No active auction" };
    const h = S.houses[houseId];
    if (!h) return { ok: false, error: "Invalid house" };
    if (Array.isArray(h.skills) && h.skills.includes(S.auction.skill)) {
      return { ok: false, error: "You already own this skill" };
    }
    const amt = Math.floor(Number(msg.amount) || 0);
    const prev = Number(S.auction.bids?.[houseId]?.amount) || 0;
    if (amt <= 0) return { ok: false, error: "Enter a positive bid amount" };
    if (amt <= prev) return { ok: false, error: `Bid must exceed your current bid ($${prev})` };
    if (amt > h.money) return { ok: false, error: `Not enough money (have $${h.money})` };
    S.auction.bids[houseId] = { amount: amt, ts: now };
    S.v++;
    return { ok: true, ack: `Bid $${amt} placed!` };
  }

  if (msg.type === "grant") {
    if (role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    return grantResource(S, houseId, msg.kind, msg.amount);
  }

  if (role !== "host" && role !== "staff") return { ok: false, error: "Staff/Host access required" };

  if (msg.type === "grantSkill") {
    if (!getSessionMeta(S.sessionId).hasSkills) {
      return { ok: false, error: "Skills are only available in Session 3 & 4 (or Demo)" };
    }
    const h = S.houses[houseId];
    const def = SKILLS[msg.skill];
    if (!h || !def) return { ok: false, error: "Invalid house or skill" };
    if (!Array.isArray(h.skills)) h.skills = [];
    if (h.skills.includes(msg.skill)) {
      return { ok: false, error: `${h.name} already has ${def.name}` };
    }
    h.skills.push(msg.skill);
    S.skillEvent = {
      skill: def.id,
      house: h.id,
      source: "grant",
      amount: 0,
      text: `${h.name} received ${def.name}!`,
      expiresAt: now + AUCTION_RESULT_MS,
    };
    say(S, `${def.icon} ${h.name} unlocked ${def.name}!`);
    S.v++;
    return { ok: true, ack: `Granted ${def.name} to ${h.name}` };
  }

  if (msg.type === "revokeSkill") {
    const h = S.houses[houseId];
    const def = SKILLS[msg.skill];
    if (!h || !def) return { ok: false, error: "Invalid house or skill" };
    if (!Array.isArray(h.skills)) h.skills = [];
    const idx = h.skills.indexOf(msg.skill);
    if (idx === -1) return { ok: false, error: `${h.name} does not have ${def.name}` };
    h.skills.splice(idx, 1);
    say(S, `${h.name} lost ${def.name}`);
    S.v++;
    return { ok: true, ack: `Revoked ${def.name} from ${h.name}` };
  }

  if (msg.type === "setJet") {
    if (!getSessionMeta(S.sessionId).hasJet) {
      return { ok: false, error: "Attack Jet is only available in Session 5 (or Demo)" };
    }
    const h = S.houses[houseId];
    if (!h) return { ok: false, error: "Invalid house" };
    h.jet = msg.enabled !== undefined ? Boolean(msg.enabled) : !h.jet;
    say(S, h.jet ? `🛩️ ${h.name} upgraded to Attack Jet (∞ cap, clash steal)!` : `${h.name} returned to standard plane`);
    S.v++;
    return { ok: true, ack: `${h.name}: Attack Jet ${h.jet ? "ON" : "OFF"}` };
  }

  if (msg.type === "setSantaCfg") {
    if (!S.santaCfg) S.santaCfg = { enabled: true, target: SANTA_CLASH_TARGET, durSec: 10 };
    if (msg.enabled !== undefined) S.santaCfg.enabled = Boolean(msg.enabled);
    if (msg.target !== undefined) {
      S.santaCfg.target = Math.max(10, Math.min(300, Math.floor(Number(msg.target) || SANTA_CLASH_TARGET)));
    }
    if (msg.durSec !== undefined) {
      S.santaCfg.durSec = Math.max(5, Math.min(30, Math.floor(Number(msg.durSec) || 10)));
    }
    if (S.santaCfg.enabled && S.started && S.nextSantaAt === null) {
      S.nextSantaAt = scheduleNextSantaAt(now, rng);
    }
    S.v++;
    return {
      ok: true,
      ack: `Santa Clash ${S.santaCfg.enabled ? "ON" : "OFF"} · ${S.santaCfg.target} taps / ${S.santaCfg.durSec}s`,
    };
  }

  if (msg.type === "triggerSanta") {
    if (!getSessionMeta(S.sessionId).hasXmas) {
      return { ok: false, error: "Santa Clash is only available in Session 3, 4, or Demo" };
    }
    if (S.santaClash) return { ok: false, error: "A Santa Clash is already active" };
    let target = null;
    if (msg.house !== undefined && msg.house !== null && msg.house !== "") {
      const candidate = S.houses[Number(msg.house)];
      if (candidate && !candidate.fly && !isDest(S, candidate.at) && !S.clashes.some((c) => c.taps[candidate.id] !== undefined)) {
        target = candidate;
      }
    } else {
      target =
        pickSantaTarget(S, rng) ||
        S.houses.find(
          (h) => !h.fly && !isDest(S, h.at) && !S.clashes.some((c) => c.taps[h.id] !== undefined)
        );
    }
    if (!target) return { ok: false, error: "No eligible parked plane for Santa Clash" };
    startSantaClashForHouse(S, target, now);
    S.v++;
    return { ok: true, ack: `🎅 Santa Clash triggered on ${target.name} at ${target.at}!` };
  }

  if (msg.type === "startAuction") {
    if (!getSessionMeta(S.sessionId).hasSkills) {
      return { ok: false, error: "Skills are only available in Session 3 & 4 (or Demo)" };
    }
    const def = SKILLS[msg.skill];
    if (!def) return { ok: false, error: "Choose a skill to auction" };
    if (S.auction && !S.auction.result) return { ok: false, error: "An auction is already running" };
    const durSec = Math.max(10, Math.min(300, Math.floor(Number(msg.dur) || Math.round(AUCTION_MS / 1000))));
    S.auction = {
      id: now,
      skill: def.id,
      start: now,
      end: now + durSec * 1000,
      bids: {},
      result: null,
    };
    say(S, `🔨 Auction started for ${def.icon} ${def.name} (${durSec}s)!`);
    S.v++;
    return { ok: true, ack: `Auction started: ${def.name} (${durSec}s)` };
  }

  if (msg.type === "endAuction") {
    if (!S.auction || S.auction.result) return { ok: false, error: "No active auction" };
    resolveAuction(S, now);
    S.v++;
    return { ok: true, ack: "Auction ended" };
  }

  if (msg.type === "cancelAuction") {
    if (!S.auction) return { ok: false, error: "No active auction" };
    S.auction = null;
    say(S, "Auction cancelled");
    S.v++;
    return { ok: true, ack: "Auction cancelled" };
  }

  if (msg.type === "skillEvent") {
    if (msg.clear) {
      S.skillEvent = null;
      S.v++;
      return { ok: true, ack: "Skill event closed" };
    }
    if (!getSessionMeta(S.sessionId).hasSkills) {
      return { ok: false, error: "Skills are only available in Session 3 & 4 (or Demo)" };
    }
    const def = SKILLS[msg.skill];
    const text = String(msg.text || "").trim().slice(0, 240);
    if (!def) return { ok: false, error: "Choose a skill for the event" };
    if (!text) return { ok: false, error: "Enter event instructions text" };
    S.skillEvent = { skill: def.id, text };
    S.v++;
    return { ok: true, ack: `Event broadcasted: ${def.name}` };
  }

  if (msg.type === "start") {
    if (!S.started && !S.countdownEnd) {
      S.countdownEnd = now + 3000;
      S.v++;
    }
    return { ok: true };
  }
  if (msg.type === "newMission") {
    newMission(S, now, rng);
    return { ok: true };
  }
  if (msg.type === "setAudio") {
    if (role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    if (!S.audioCfg || typeof S.audioCfg !== "object") S.audioCfg = { muted: false, volume: 0.8 };
    if (msg.muted !== undefined) S.audioCfg.muted = Boolean(msg.muted);
    if (msg.volume !== undefined) {
      const vol = Number(msg.volume);
      if (Number.isFinite(vol)) S.audioCfg.volume = Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
    }
    S.v++;
    return { ok: true };
  }
  if (msg.type === "testAudio") {
    if (role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    pushFx(S, { type: "test-audio" }, now);
    S.v++;
    return { ok: true, ack: "Sent test sound to Host" };
  }
  if (msg.type === "setDur") {
    S.dur = Math.max(30, Math.min(3600, Math.floor(Number(msg.dur) || DEFAULT_DUR)));
    S.v++;
    return { ok: true };
  }
  if (msg.type === "setLastRound") {
    S.lastRound = msg.lastRound !== undefined ? Boolean(msg.lastRound) : !S.lastRound;
    say(
      S,
      S.lastRound
        ? "Final Round marked by Staff — game ends when timer reaches 0:00"
        : "Final Round cancelled by Staff"
    );
    S.v++;
    return { ok: true, ack: S.lastRound ? "Final Round: ON" : "Final Round: OFF" };
  }
  if (msg.type === "setLeaderboard") {
    const total = S.houses.length;
    const action = msg.action || "auto";
    if (action === "reset") {
      S.lbReveal = { mode: "idle", count: 0, ts: now };
      S.v++;
      return { ok: true, ack: "Leaderboard reset" };
    }
    if (action === "auto") {
      S.lbReveal = { mode: "auto", count: total, ts: now };
      S.v++;
      return { ok: true, ack: "Leaderboard reveal started (auto)" };
    }
    if (action === "step") {
      const cur = S.lbReveal?.mode === "idle" ? 0 : Number(S.lbReveal?.count) || 0;
      const next = Math.min(total, cur + 1);
      S.lbReveal = { mode: "step", count: next, ts: now };
      S.v++;
      return { ok: true, ack: `Leaderboard revealed ${next}/${total}` };
    }
    if (action === "all") {
      S.lbReveal = { mode: "step", count: total, ts: now };
      S.v++;
      return { ok: true, ack: `Leaderboard showing all ${total}` };
    }
    return { ok: false, error: "Invalid leaderboard action" };
  }
  if (msg.type === "setBiz") {
    const h = S.houses[houseId];
    if (!h) return { ok: false, error: "Invalid house" };
    const amt = Math.max(0, Math.min(200, Math.floor(Number(msg.amount) || 0)));
    h.biz = amt;
    say(S, `${h.name} Business Class set to ${amt} seats for this round`);
    S.v++;
    return { ok: true, ack: `${h.name}: ${amt} Business Class seats` };
  }
  if (msg.type === "setMaxPax") {
    const h = S.houses[houseId];
    if (!h) return { ok: false, error: "Invalid house" };
    const amt = Math.max(1, Math.min(500, Math.floor(Number(msg.amount) || MAX_PAX)));
    h.maxPax = amt;
    say(S, `${h.name} Max Pax set to ${amt}`);
    S.v++;
    return { ok: true, ack: `${h.name}: Max Pax ${amt}` };
  }
  if (msg.type === "setSpawn") {
    if (msg.rateScale !== undefined) {
      const r = Number(msg.rateScale);
      if (Number.isFinite(r) && r > 0) {
        S.rateScale = Math.round(Math.max(0.1, Math.min(20, r)) * 100) / 100;
      }
    }
    if (msg.maxWait !== undefined) {
      const m = Number(msg.maxWait);
      if (Number.isFinite(m) && m >= 0) S.maxWait = Math.min(1000, Math.floor(m));
    }
    S.v++;
    return { ok: true, ack: `Spawn ${S.rateScale}x · Max waiting ${S.maxWait || "∞"}` };
  }
  if (msg.type === "pause") {
    if (!S.paused) {
      S.paused = true;
      S.pausedAt = now;
      say(S, "Game paused by Host");
      S.v++;
    }
    return { ok: true };
  }
  if (msg.type === "resume") {
    if (S.paused && S.pausedAt !== null) {
      const shift = Math.max(0, now - S.pausedAt);
      S.t0 += shift;
      S.lastTick = now;
      for (const c of S.clashes) c.end += shift;
      if (S.santaClash) S.santaClash.end += shift;
      if (S.nextSantaAt !== null) S.nextSantaAt += shift;
      if (S.auction && !S.auction.result) S.auction.end += shift;
      if (S.skillEvent?.expiresAt) S.skillEvent.expiresAt += shift;
      for (const h of S.houses) {
        if (h.fly) {
          h.fly.t0 += shift;
          h.fly.t1 += shift;
        }
        if (h.nb) h.nb += shift;
      }
      S.paused = false;
      S.pausedAt = null;
      if (S.ended) {
        S.ended = false;
        S.lastRound = false;
      }
      say(S, "Game resumed");
      S.v++;
    }
    return { ok: true };
  }
  if (msg.type === "reset") {
    const fresh = createInitialState(now, rng, {
      sessionId: S.sessionId || "demo",
      carryHouses: msg.carryHouses || null,
    });
    Object.assign(S, fresh);
    say(S, "Game reset by Staff");
    return { ok: true };
  }
  if (msg.type === "board") {
    const h = S.houses[houseId];
    if (!h || h.fly || h.picked || isDest(S, h.at)) return { ok: false, error: "Cannot board" };
    if (h.jet) return { ok: false, error: "Attack Jet cannot board from airports — clash with rivals to steal passengers" };
    const cap = houseMaxPax(h);
    if (h.pax >= cap) return { ok: false, error: `Plane is full (max ${cap})` };
    const n = Math.min(Math.floor(S.pool[h.at]), cap - h.pax);
    S.pool[h.at] -= n;
    h.pax += n;
    h.picked = true;
    S.v++;
    return { ok: true };
  }
  if (msg.type === "off") {
    const h = S.houses[houseId];
    if (!h || h.fly || !h.pax) return { ok: false, error: "Cannot drop passengers" };
    S.pool[h.at] += h.pax;
    h.pax = 0;
    h.nb = now + COOLDOWN_MS;
    S.v++;
    return { ok: true };
  }

  return { ok: false, error: "Unknown action" };
}

export function nextEventAt(S, now = Date.now()) {
  const auAt =
    !S.paused && S.auction
      ? S.auction.result
        ? S.auction.result.endedAt + AUCTION_RESULT_MS
        : S.auction.end
      : null;
  const evAt = !S.paused && S.skillEvent?.expiresAt ? S.skillEvent.expiresAt : null;
  if (!S.started) {
    let next = S.countdownEnd || null;
    if (auAt !== null && (next === null || auAt < next)) next = auAt;
    if (evAt !== null && (next === null || evAt < next)) next = evAt;
    return next !== null ? Math.max(now + 100, next) : null;
  }
  if (S.paused || S.ended) return null;
  let next = now + 1000;
  const missionEnd = S.t0 + S.dur * 1000;
  if (missionEnd < next) next = missionEnd;
  if (auAt !== null && auAt < next) next = auAt;
  if (evAt !== null && evAt < next) next = evAt;
  if (S.santaClash && S.santaClash.end < next) next = S.santaClash.end;
  if (!S.santaClash && S.nextSantaAt !== null && S.nextSantaAt < next) next = S.nextSantaAt;
  for (const c of S.clashes) {
    if (c.end < next) next = c.end;
  }
  for (const h of S.houses) {
    if (h.fly && h.fly.t1 < next) next = h.fly.t1;
    if (h.nb && h.nb > now && h.nb < next) next = h.nb;
  }
  return Math.max(now + 100, next);
}

export function packState(S, now = Date.now(), extra = {}) {
  const effNow = S.paused && S.pausedAt ? S.pausedAt : now;
  const cs = (Array.isArray(S.clashes) ? S.clashes : []).map((c) => ({
    k: `${c.at}:${c.end}`,
    at: c.at,
    end: c.end,
    t: Math.max(0, c.end - effNow),
    taps: c.taps,
    i: Object.keys(c.taps).map(Number),
  }));
  return {
    v: S.v,
    sid: S.sessionId || "demo",
    serverNow: now,
    started: Boolean(S.started),
    countdownEnd: S.countdownEnd || null,
    paused: S.paused,
    lastRound: Boolean(S.lastRound),
    ended: Boolean(S.ended),
    lbReveal: S.lbReveal || { mode: "idle", count: 0, ts: 0 },
    dur: S.dur,
    rateScale: S.rateScale ?? 1,
    maxWait: S.maxWait ?? 0,
    d: getDests(S)[0] || "",
    ds: getDests(S),
    t0: S.t0,
    tl: S.started ? Math.max(0, Math.round(S.dur - (effNow - S.t0) / 1000)) : S.dur,
    p: Object.fromEntries(AP.map((a) => [a.c, Math.floor(S.pool[a.c])])),
    h: S.houses.map((h) => ({
      id: h.id,
      name: h.name,
      col: h.col,
      at: h.at,
      prev: h.prev,
      fuel: Math.round(h.fuel),
      tk: h.tk,
      pax: h.pax,
      maxPax: h.jet ? null : houseMaxPax(h),
      jet: Boolean(h.jet),
      biz: Math.max(0, Math.floor(Number(h.biz) || 0)),
      money: h.money,
      picked: h.picked,
      fly: h.fly,
      skills: Array.isArray(h.skills) ? h.skills : [],
    })),
    cs,
    c: cs[0] || null,
    sc: S.santaClash
      ? {
          k: `santa:${S.santaClash.id}`,
          id: S.santaClash.id,
          house: S.santaClash.house,
          at: S.santaClash.at,
          taps: S.santaClash.taps,
          target: S.santaClash.target,
          end: S.santaClash.end,
          t: Math.max(0, S.santaClash.end - effNow),
        }
      : null,
    scCfg: S.santaCfg || { enabled: true, target: SANTA_CLASH_TARGET, durSec: 10 },
    audio: S.audioCfg || { muted: false, volume: 0.8 },
    ev: S.skillEvent || null,
    au: S.auction
      ? {
          id: S.auction.id,
          skill: S.auction.skill,
          end: S.auction.end,
          t: Math.max(0, S.auction.end - effNow),
          bids: S.auction.bids,
          result: S.auction.result,
        }
      : null,
    fx: Array.isArray(S.fx) ? S.fx.filter((f) => now - f.ts < FX_TTL_MS) : [],
    lg: S.log.slice(0, 6),
    ...extra,
  };
}
