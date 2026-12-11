import {
  AP,
  BIZ,
  CLASH_MS,
  COL,
  COOLDOWN_MS,
  DEFAULT_DUR,
  FARE,
  FLIGHT_MS,
  G,
  MAXF,
  MAX_PAX,
  MAX_TK,
  SKILLS,
  STARTS,
  cost,
  getSessionMeta,
  nb,
} from "../public/shared.js";

function houseMaxPax(h) {
  const cap = Number(h?.maxPax);
  return Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : MAX_PAX;
}

function roomLeft(h) {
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
  if (S.skillEvent === undefined) S.skillEvent = null;
  if (!Number.isFinite(Number(S.rateScale)) || S.rateScale <= 0) S.rateScale = 1;
  if (!Number.isFinite(Number(S.maxWait)) || S.maxWait < 0) S.maxWait = 0;
  if (Array.isArray(S.houses)) {
    for (let i = 0; i < S.houses.length; i++) {
      const h = S.houses[i];
      if (!Array.isArray(h.skills)) h.skills = [];
      h.col = COL[i] || h.col;
      h.maxPax = houseMaxPax(h);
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
    pool[a.c] = 10;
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
    lastTick: now,
    t0: now,
    dest: "",
    clash: null,
    trap: null,
    skillEvent: null,
    pool,
    rate,
    houses,
    log: [],
  };
  newMission(S, now, rng);
  return S;
}

export function newMission(S, now = Date.now(), rng = Math.random) {
  const choices = AP.map((a) => a.c).filter((c) => c !== S.dest);
  S.dest = choices[Math.floor(rng() * choices.length)];
  S.t0 = now;
  S.trap = null;
  if (S.clash && S.clash.at === S.dest) S.clash = null;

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
  say(S, `New destination: ${G[S.dest].n}`);
  S.v++;
}

function settleDestinationArrival(S, h) {
  if (h.at !== S.dest) return;
  if (S.trap && S.trap.at === S.dest && S.trap.by !== h.id && h.pax > 0) {
    const remaining = Math.floor(h.pax / 2);
    const lost = h.pax - remaining;
    h.pax = remaining;
    S.trap = null;
    say(S, `🕸️ ${h.name} hit a hidden trap at ${h.at}! Lost ${lost} passengers`);
  }
  if (h.pax > 0) {
    const bizCount = Math.min(h.pax, Math.max(0, Math.floor(Number(h.biz) || 0)));
    const pay = bizCount * BIZ + (h.pax - bizCount) * FARE;
    h.money += pay;
    say(S, `${h.name} landed at ${h.at} with ${h.pax} passengers: +$${pay}`);
    h.pax = 0;
  }
}

function arrive(S, h) {
  const f = h.fly;
  h.at = f.to;
  h.fly = null;
  h.picked = false;
  h.fresh = true;

  settleDestinationArrival(S, h);
}

function resolveClash(S) {
  const c = S.clash;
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
  S.clash = null;
}

export function advanceGame(S, now = Date.now(), rng = Math.random) {
  if (!S.started) {
    if (S.countdownEnd && now >= S.countdownEnd) {
      S.started = true;
      S.countdownEnd = null;
      S.paused = false;
      S.pausedAt = null;
      S.t0 = now;
      S.lastTick = now;
      say(S, `Game started! Fly to ${G[S.dest].n}`);
      S.v++;
      return true;
    }
    return false;
  }
  if (S.paused) return false;

  let changed = false;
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
      arrive(S, h);
      changed = true;
    }
  }

  // Single parked plane auto-boards once upon landing (after cooldown if any).
  for (const h of S.houses) {
    if (
      !h.fly &&
      h.at !== S.dest &&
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

  // Clash when >1 plane is parked at a non-destination airport and at least one just arrived.
  if (!S.clash) {
    const seen = {};
    for (const h of S.houses) {
      if (!h.fly && h.at !== S.dest) {
        (seen[h.at] = seen[h.at] || []).push(h);
      }
    }
    const clashAirport = Object.keys(seen).find(
      (code) => seen[code].length > 1 && seen[code].some((x) => x.fresh)
    );
    if (clashAirport) {
      for (const x of seen[clashAirport]) {
        S.pool[clashAirport] += x.pax;
        x.pax = 0;
        x.fresh = false;
      }
      S.clash = {
        at: clashAirport,
        taps: Object.fromEntries(seen[clashAirport].map((x) => [x.id, 0])),
        end: now + CLASH_MS,
      };
      say(S, `CLASH at ${G[clashAirport].n}!`);
      changed = true;
    }
  } else if (now >= S.clash.end) {
    resolveClash(S);
    changed = true;
  }

  if (now - S.t0 >= S.dur * 1000) {
    newMission(S, now, rng);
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

function useHouseSkill(S, houseId, skillId) {
  if (!getSessionMeta(S.sessionId).hasSkills) {
    return { ok: false, error: "Skills are only available in Session 3 & 4 (or Demo)" };
  }
  const h = S.houses[houseId];
  const def = SKILLS[skillId];
  if (!h || !def) return { ok: false, error: "Invalid house or skill" };
  if (!Array.isArray(h.skills) || !h.skills.includes(skillId)) {
    return { ok: false, error: "Skill not available" };
  }

  if (skillId === "warp") {
    if (h.fly) return { ok: false, error: "Cannot warp while in flight" };
    if (!S.dest || h.at === S.dest) return { ok: false, error: "Already at Target Landmark" };
    consumeSkill(h, skillId);
    h.at = S.dest;
    h.prev = "";
    h.picked = false;
    h.fresh = true;
    say(S, `⚡ ${h.name} activated ${def.name} directly to ${S.dest}!`);
    settleDestinationArrival(S, h);
    S.v++;
    return { ok: true, ack: `⚡ Warped to ${G[S.dest]?.n || S.dest}` };
  }

  if (skillId === "hijack") {
    if (S.clash && S.clash.taps[h.id] !== undefined) {
      const at = S.clash.at;
      const room = roomLeft(h);
      const take = Math.min(Math.floor(S.pool[at]), room);
      h.pax += take;
      h.picked = true;
      S.pool[at] -= take;
      S.clash = null;
      consumeSkill(h, skillId);
      say(S, `💣 ${h.name} detonated ${def.name} at ${at} and took ${take} passengers!`);
      S.v++;
      return { ok: true, ack: `💣 Stole ${take} passengers at ${at}` };
    }
    if (!h.fly && h.at !== S.dest) {
      const rivals = parkedAt(S, h.at).filter((x) => x.id !== h.id);
      if (rivals.length > 0) {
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
        S.v++;
        return { ok: true, ack: `💣 Stole ${take} passengers at ${h.at}` };
      }
    }
    return { ok: false, error: "Need another plane at the same airport or an active clash" };
  }

  if (skillId === "trap") {
    if (!S.dest) return { ok: false, error: "No active Landmark destination" };
    if (S.trap && S.trap.at === S.dest && S.trap.by === h.id) {
      return { ok: false, error: "Your trap is already armed at this Landmark" };
    }
    S.trap = { at: S.dest, by: h.id };
    consumeSkill(h, skillId);
    S.v++;
    return { ok: true, ack: `🕸️ ${def.name} armed secretly at ${G[S.dest]?.n || S.dest}` };
  }

  return { ok: false, error: "Unknown skill" };
}

export function applyAction(S, role, msg, now = Date.now(), rng = Math.random) {
  if (!msg || typeof msg.type !== "string") return { ok: false, error: "Bad message" };
  const houseId = Number(msg.house);

  if (!S.started && !["start", "reset", "setDur", "setBiz", "setMaxPax", "setSpawn", "newMission", "grant", "grantSkill", "skillEvent"].includes(msg.type)) {
    return { ok: false, error: "Game has not started yet" };
  }

  if (S.paused && !["resume", "reset", "setDur", "setBiz", "setMaxPax", "setSpawn", "skillEvent"].includes(msg.type)) {
    return { ok: false, error: "Game is paused" };
  }

  if (msg.type === "fly") {
    if (role !== "team" && role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    return flyHouse(S, houseId, msg.to, now);
  }

  if (msg.type === "tap") {
    if (role !== "team" && role !== "host") return { ok: false, error: "Unauthorized" };
    if (!S.clash || S.clash.taps[houseId] === undefined) {
      return { ok: false, error: "No active clash for house" };
    }
    S.clash.taps[houseId]++;
    S.v++;
    return { ok: true };
  }

  if (msg.type === "useSkill") {
    if (role !== "team" && role !== "host" && role !== "staff") return { ok: false, error: "Unauthorized" };
    return useHouseSkill(S, houseId, msg.skill);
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
    say(S, `${def.icon} ${h.name} unlocked ${def.name}!`);
    S.v++;
    return { ok: true, ack: `Granted ${def.name} to ${h.name}` };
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
  if (msg.type === "setDur") {
    S.dur = Math.max(30, Math.min(3600, Math.floor(Number(msg.dur) || DEFAULT_DUR)));
    S.v++;
    return { ok: true };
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
      if (Number.isFinite(r) && r > 0) S.rateScale = Math.max(0.1, Math.min(20, r));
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
      if (S.clash) S.clash.end += shift;
      for (const h of S.houses) {
        if (h.fly) {
          h.fly.t0 += shift;
          h.fly.t1 += shift;
        }
        if (h.nb) h.nb += shift;
      }
      S.paused = false;
      S.pausedAt = null;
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
    if (!h || h.fly || h.picked || h.at === S.dest) return { ok: false, error: "Cannot board" };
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
  if (msg.type === "startClash") {
    const h = S.houses[houseId];
    if (!h) return { ok: false, error: "Invalid house" };
    const hs = S.houses.filter((x) => !x.fly && !x.picked && x.at === h.at);
    if (hs.length > 1 && h.at !== S.dest) {
      S.clash = {
        at: h.at,
        taps: Object.fromEntries(hs.map((x) => [x.id, 0])),
        end: now + CLASH_MS,
      };
      S.v++;
      return { ok: true };
    }
    return { ok: false, error: "Need 2+ eligible planes" };
  }
  if (msg.type === "resolveClash") {
    if (!S.clash) return { ok: false, error: "No clash" };
    resolveClash(S);
    S.v++;
    return { ok: true };
  }
  if (msg.type === "cancelClash") {
    S.clash = null;
    S.v++;
    return { ok: true };
  }

  return { ok: false, error: "Unknown action" };
}

export function nextEventAt(S, now = Date.now()) {
  if (!S.started) {
    return S.countdownEnd ? Math.max(now + 100, S.countdownEnd) : null;
  }
  if (S.paused) return null;
  let next = now + 1000;
  const missionEnd = S.t0 + S.dur * 1000;
  if (missionEnd < next) next = missionEnd;
  if (S.clash && S.clash.end < next) next = S.clash.end;
  for (const h of S.houses) {
    if (h.fly && h.fly.t1 < next) next = h.fly.t1;
    if (h.nb && h.nb > now && h.nb < next) next = h.nb;
  }
  return Math.max(now + 100, next);
}

export function packState(S, now = Date.now(), extra = {}) {
  const effNow = S.paused && S.pausedAt ? S.pausedAt : now;
  return {
    v: S.v,
    sid: S.sessionId || "demo",
    serverNow: now,
    started: Boolean(S.started),
    countdownEnd: S.countdownEnd || null,
    paused: S.paused,
    dur: S.dur,
    rateScale: S.rateScale ?? 1,
    maxWait: S.maxWait ?? 0,
    d: S.dest,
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
      maxPax: houseMaxPax(h),
      biz: Math.max(0, Math.floor(Number(h.biz) || 0)),
      money: h.money,
      picked: h.picked,
      fly: h.fly,
      skills: Array.isArray(h.skills) ? h.skills : [],
    })),
    c: S.clash
      ? {
          k: `${S.clash.at}${S.clash.end}`,
          at: S.clash.at,
          end: S.clash.end,
          t: Math.max(0, S.clash.end - effNow),
          taps: S.clash.taps,
          i: Object.keys(S.clash.taps).map(Number),
        }
      : null,
    ev: S.skillEvent || null,
    lg: S.log.slice(0, 6),
    ...extra,
  };
}
