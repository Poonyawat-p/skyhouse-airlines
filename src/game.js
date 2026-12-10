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
  STARTS,
  cost,
  nb,
} from "../public/shared.js";

function say(S, msg) {
  S.log.unshift(msg);
  if (S.log.length > 8) S.log.length = 8;
}

function parkedAt(S, code) {
  return S.houses.filter((h) => !h.fly && h.at === code);
}

export function createInitialState(now = Date.now(), rng = Math.random) {
  const pool = {};
  const rate = {};
  for (const a of AP) {
    pool[a.c] = 10;
    rate[a.c] = 2 + Math.floor(rng() * 7);
  }
  const houses = COL.map((col, id) => ({
    id,
    name: `House ${id + 1}`,
    col,
    at: STARTS[id],
    prev: "",
    fuel: 80,
    tk: 0,
    biz: 0,
    pax: 0,
    money: 0,
    fly: null,
    hd: 0,
    picked: false,
    fresh: false,
    nb: 0,
  }));

  const S = {
    v: 1,
    started: false,
    countdownEnd: null,
    dur: DEFAULT_DUR,
    paused: false,
    pausedAt: null,
    lastTick: now,
    t0: now,
    dest: "",
    clash: null,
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

function arrive(S, h) {
  const f = h.fly;
  h.at = f.to;
  h.fly = null;
  h.picked = false;
  h.fresh = true;

  if (h.fuel <= 0 && h.pax > 0) {
    S.pool[h.at] += h.pax;
    say(S, `${h.name} ran out of fuel. ${h.pax} passengers booted off at ${h.at}`);
    h.pax = 0;
    return;
  }

  if (h.at === S.dest && h.pax > 0) {
    const bizCount = Math.min(h.pax, h.biz);
    const pay = bizCount * BIZ + (h.pax - bizCount) * FARE;
    h.money += pay;
    say(S, `${h.name} landed at ${h.at} with ${h.pax} passengers: +$${pay}`);
    h.pax = 0;
  }
}

function resolveClash(S) {
  const c = S.clash;
  if (!c) return;
  const ids = Object.keys(c.taps);
  const tot = ids.reduce((sum, id) => sum + c.taps[id], 0) || 1;
  const avail = Math.floor(S.pool[c.at]);

  for (const id of ids) {
    const h = S.houses[Number(id)];
    const n = Math.floor((avail * c.taps[id]) / tot);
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
    for (const a of AP) {
      S.pool[a.c] += (S.rate[a.c] / 60) * dt;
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
      h.fuel > 0 &&
      now >= (h.nb || 0) &&
      !h.picked &&
      parkedAt(S, h.at).length === 1
    ) {
      const k = Math.floor(S.pool[h.at]);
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

  if (kind === "tk") h.tk += n;
  else if (kind === "fuel") h.fuel = Math.min(MAXF, h.fuel + n);
  else if (kind === "biz") h.biz += n;
  else return { ok: false, error: "Invalid reward kind" };

  const label = kind === "tk" ? "tickets" : kind === "fuel" ? "fuel" : "business seats";
  const msg = `${h.name} received +${n} ${label}`;
  say(S, msg);
  S.v++;
  return { ok: true, ack: msg };
}

function flyHouse(S, houseId, to, now) {
  const h = S.houses[houseId];
  if (!h || typeof to !== "string" || !G[to]) return { ok: false, error: "Invalid route" };
  if (h.fly || h.tk < 1 || h.fuel < 1 || to === h.prev || !nb(h.at).includes(to)) {
    return { ok: false, error: "Cannot fly to that airport" };
  }
  const c = cost(h.at, to);
  h.prev = h.at;
  h.tk--;
  h.fuel = Math.max(0, h.fuel - c);
  h.hd = 0;
  h.fly = { from: h.at, to, t0: now, t1: now + FLIGHT_MS };
  S.v++;
  return { ok: true };
}

export function applyAction(S, role, msg, now = Date.now(), rng = Math.random) {
  if (!msg || typeof msg.type !== "string") return { ok: false, error: "Bad message" };
  const houseId = Number(msg.house);

  if (!S.started && !["start", "reset", "setDur", "newMission", "grant"].includes(msg.type)) {
    return { ok: false, error: "Game has not started yet" };
  }

  if (S.paused && !["resume", "reset", "setDur"].includes(msg.type)) {
    return { ok: false, error: "Game is paused" };
  }

  if (msg.type === "fly") {
    if (role !== "team" && role !== "host" && role !== "staff") return { ok: false, error: "Unauthorized" };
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

  if (msg.type === "grant") {
    if (role !== "staff" && role !== "host") return { ok: false, error: "Unauthorized" };
    return grantResource(S, houseId, msg.kind, msg.amount);
  }

  if (role !== "host" && role !== "staff") return { ok: false, error: "Staff/Host access required" };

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
    const fresh = createInitialState(now, rng);
    Object.assign(S, fresh);
    say(S, "Game reset by Host");
    return { ok: true };
  }
  if (msg.type === "board") {
    const h = S.houses[houseId];
    if (!h || h.fly || h.picked || h.at === S.dest) return { ok: false, error: "Cannot board" };
    const n = Math.floor(S.pool[h.at]);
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

export function packState(S, now = Date.now()) {
  const effNow = S.paused && S.pausedAt ? S.pausedAt : now;
  return {
    v: S.v,
    serverNow: now,
    started: Boolean(S.started),
    countdownEnd: S.countdownEnd || null,
    paused: S.paused,
    dur: S.dur,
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
      biz: h.biz,
      money: h.money,
      picked: h.picked,
      fly: h.fly,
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
    lg: S.log.slice(0, 6),
  };
}
