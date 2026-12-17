import { describe, expect, it } from "vitest";
import {
  AUCTION_MS,
  AUCTION_RESULT_MS,
  BIZ,
  CLASH_MS,
  FARE,
  FLIGHT_MS,
  MAXF,
  MAX_PAX,
  MAX_TK,
  SANTA_CLASH_MS,
  SANTA_CLASH_TARGET,
  SANTA_INTERVAL_MIN_MS,
  SESSIONS,
  STARTS,
  calcFuelFromTimer,
  cost,
  fl,
} from "../public/shared.js";
import {
  advanceGame,
  applyAction,
  createInitialState,
  extractCarryHouses,
  normalizeState,
  packState,
  pickSantaTarget,
} from "../src/game.js";

const zeroRng = () => 0;

describe("Skyhouse game engine", () => {
  it("pays uniform FARE rate for all passengers on arrival at destination", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["PEK", "NBO"];
    const h = S.houses[0];
    h.at = "BKK";
    h.at = "BKK";
    h.tk = 2;
    h.fuel = 80;
    h.pax = 10;

    const flyRes = applyAction(S, "staff", { type: "fly", house: 0, to: "PEK" }, t0 + 100);
    expect(flyRes.ok).toBe(true);
    expect(h.tk).toBe(1);
    expect(h.fuel).toBe(80 - cost("BKK", "PEK"));

    advanceGame(S, t0 + 100 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("PEK");
    expect(h.pax).toBe(0);
    expect(h.money).toBe(10 * FARE);
  });

  it("allows flying back and forth between two airports and unlimited maxPax upgrades", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["SYD", "JFK"];
    const h = S.houses[0];
    h.at = "BKK";
    expect(h.maxPax).toBe(50);

    // Upgrade capacity +1 multiple times with no upper limit
    for (let i = 0; i < 5; i++) {
      expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "cap", amount: 1 }).ok).toBe(true);
    }
    expect(h.maxPax).toBe(55);

    // Fly BKK -> DEL, then immediately back DEL -> BKK
    h.tk = 1;
    h.fuel = 80;
    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "DEL" }, t0 + 3100).ok).toBe(true);
    advanceGame(S, t0 + 3100 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("DEL");

    h.tk = 1;
    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "BKK" }, t0 + 5000).ok).toBe(true);
    advanceGame(S, t0 + 5000 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("BKK");
  });

  it("assigns per-round Business Class seats (BIZ=250), adjusts spawn rate/maxWait, and wraps Pacific globe routes", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    // Assign 3 Business Class seats to House 0 before starting the round
    expect(applyAction(S, "staff", { type: "setBiz", house: 0, amount: 3 }, t0).ok).toBe(true);
    expect(applyAction(S, "staff", { type: "setSpawn", rateScale: 2, maxWait: 12 }, t0).ok).toBe(true);
    expect(S.houses[0].biz).toBe(3);

    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["PEK", "NBO"];
    S.houses[0].at = "BKK";
    S.houses[0].tk = 1;
    S.houses[0].fuel = 80;
    S.houses[0].pax = 10;

    // Team (#play) can now choose destination and fly
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "PEK" }, t0 + 3100).ok).toBe(true);
    advanceGame(S, t0 + 3100 + FLIGHT_MS, zeroRng);
    expect(S.houses[0].money).toBe(3 * BIZ + 7 * FARE);

    // Spawn starts at 0 and respects maxWait = 12
    advanceGame(S, t0 + 300_000, zeroRng);
    expect(S.pool.HNL).toBeLessThanOrEqual(12);
    expect(S.pool.HNL).toBeGreaterThanOrEqual(10);

    // Pacific wrap-around routes (PPT <-> AKL, HNL <-> TYO, ANC <-> YKS)
    expect(cost("PPT", "AKL")).toBeLessThan(15);
    const mid = fl("PPT", "AKL", 0.5);
    expect(mid.x).toBeGreaterThanOrEqual(0);
    expect(mid.x).toBeLessThan(1400);

    // Reset clears per-round Business Class back to 0
    applyAction(S, "staff", { type: "reset" }, t0 + 700_000);
    expect(S.houses[0].biz).toBe(0);
  });

  it("blocks flight when fuel < route cost and allows exact fuel", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["PEK", "NBO"];
    const h = S.houses[0];
    h.at = "BKK";
    h.tk = 1;
    const need = cost("BKK", "PEK");
    h.fuel = need - 1;
    h.pax = 5;

    const failRes = applyAction(S, "staff", { type: "fly", house: 0, to: "PEK" }, t0 + 100);
    expect(failRes.ok).toBe(false);
    expect(h.tk).toBe(1);
    expect(h.fuel).toBe(need - 1);
    expect(h.fly).toBeNull();

    // Exact fuel succeeds and delivers passengers safely
    h.fuel = need;
    const okRes = applyAction(S, "staff", { type: "fly", house: 0, to: "PEK" }, t0 + 120);
    expect(okRes.ok).toBe(true);
    expect(h.fuel).toBe(0);

    advanceGame(S, t0 + 120 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("PEK");
    expect(h.pax).toBe(0);
    expect(h.money).toBe(5 * FARE);
  });

  it("fixes staff fuel grant to add requested amount up to MAXF", () => {
    const S = createInitialState(1_000, zeroRng);
    S.houses[1].fuel = 50;

    const r = applyAction(S, "staff", { type: "grant", house: 1, kind: "fuel", amount: 35 });
    expect(r.ok).toBe(true);
    expect(S.houses[1].fuel).toBe(85);

    applyAction(S, "staff", { type: "grant", house: 1, kind: "fuel", amount: 35 });
    expect(S.houses[1].fuel).toBe(MAXF);
  });

  it("triggers 7s clash pooling onboard+waiting pax and splits by atomic taps", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["SYD", "JFK"];

    // House 0 parked at DEL with 6 onboard pax
    S.houses[0].at = "DEL";
    S.houses[0].pax = 6;
    S.houses[0].picked = true;
    S.houses[0].fresh = false;
    S.pool.DEL = 14;

    // House 1 flies from BKK to DEL with 4 onboard pax
    S.houses[1].at = "BKK";
    S.houses[1].tk = 1;
    S.houses[1].fuel = 80;
    S.houses[1].pax = 4;

    applyAction(S, "staff", { type: "fly", house: 1, to: "DEL" }, t0 + 100);
    advanceGame(S, t0 + 100 + FLIGHT_MS, zeroRng);

    // Clash starts: pool should be 14 + 6 + 4 = 24 (plus tiny dt spawn)
    expect(S.clashes.length).toBe(1);
    expect(S.clashes[0].at).toBe("DEL");
    expect(S.houses[0].pax).toBe(0);
    expect(S.houses[1].pax).toBe(0);

    // Tap 3 times for house 0, 1 time for house 1
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 1 });

    advanceGame(S, t0 + 100 + FLIGHT_MS + CLASH_MS, zeroRng);
    expect(S.clashes).toEqual([]);
    expect(S.houses[0].pax).toBeGreaterThan(S.houses[1].pax);
    expect(S.houses[0].pax + S.houses[1].pax).toBeGreaterThanOrEqual(24);
  });

  it("awards 0 passengers when nobody taps during clash", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["SYD", "JFK"];
    S.houses[0].at = "DEL";
    S.houses[1].at = "DEL";
    S.houses[1].fresh = true;
    S.pool.DEL = 10;

    advanceGame(S, t0 + 10, zeroRng);
    expect(S.clashes.length).toBe(1);

    advanceGame(S, t0 + 10 + CLASH_MS, zeroRng);
    expect(S.clashes).toEqual([]);
    expect(S.houses[0].pax).toBe(0);
    expect(S.houses[1].pax).toBe(0);
  });

  it("enforces role permissions and supports pause/resume", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    expect(applyAction(S, "team", { type: "grant", house: 0, kind: "tk", amount: 5 }).ok).toBe(false);
    expect(applyAction(S, "team", { type: "setBiz", house: 0, amount: 5 }).ok).toBe(false);
    expect(applyAction(S, "team", { type: "setMaxPax", house: 0, amount: 50 }).ok).toBe(false);
    expect(applyAction(S, "team", { type: "reset" }).ok).toBe(false);

    applyAction(S, "staff", { type: "pause" }, t0 + 4000);
    expect(S.paused).toBe(true);
    expect(applyAction(S, "team", { type: "tap", house: 0 }).ok).toBe(false);

    applyAction(S, "staff", { type: "resume" }, t0 + 9000);
    expect(S.paused).toBe(false);
    const snap = packState(S, t0 + 9000);
    expect(snap.tl).toBe(S.dur - 1);
  });

  it("does not trigger a phantom clash when destination rotates away from parked planes", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["CAI", "JFK"];
    S.houses[0].at = "CAI";
    S.houses[0].fresh = true;
    S.houses[1].at = "CAI";
    S.houses[1].fresh = true;

    applyAction(S, "staff", { type: "newMission" }, t0 + 1000, () => 0.5);
    expect(S.dests).not.toContain("CAI");
    advanceGame(S, t0 + 1200, () => 0.5);
    expect(S.clashes).toEqual([]);
  });

  it("runs 3-second countdown before starting and resets back to unstarted state", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    expect(S.started).toBe(false);
    expect(advanceGame(S, t0 + 5000, zeroRng)).toBe(false);
    S.houses[0].tk = 1;
    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "LAX" }, t0 + 5000).ok).toBe(false);

    expect(applyAction(S, "staff", { type: "start" }, t0 + 6000).ok).toBe(true);
    expect(S.started).toBe(false);
    expect(S.countdownEnd).toBe(t0 + 9000);
    expect(advanceGame(S, t0 + 8000, zeroRng)).toBe(false);

    expect(advanceGame(S, t0 + 9000, zeroRng)).toBe(true);
    expect(S.started).toBe(true);
    expect(S.countdownEnd).toBeNull();
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "LAX" }, t0 + 9100).ok).toBe(true);

    expect(applyAction(S, "staff", { type: "reset" }, t0 + 10_000).ok).toBe(true);
    expect(S.started).toBe(false);
    expect(S.countdownEnd).toBeNull();
    expect(S.houses[0].tk).toBe(0);
  });

  it("calculates fuel reward from 5-second blind timer accurately (0 if > 5s)", () => {
    expect(calcFuelFromTimer(5)).toBe(30);
    expect(calcFuelFromTimer(3)).toBe(18);
    expect(calcFuelFromTimer(2.5)).toBe(15);
    expect(calcFuelFromTimer(4.25)).toBe(26);
    expect(calcFuelFromTimer(0)).toBe(0);
    expect(calcFuelFromTimer(5.01)).toBe(0);
    expect(calcFuelFromTimer(10)).toBe(0);
  });

  it("allows setting initial maxPax per house before starting Round 1", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng, { sessionId: "s1" });
    expect(applyAction(S, "staff", { type: "setMaxPax", house: 0, amount: 55 }, t0).ok).toBe(true);
    expect(applyAction(S, "staff", { type: "setMaxPax", house: 1, amount: 30 }, t0).ok).toBe(true);
    expect(S.houses[0].maxPax).toBe(55);
    expect(S.houses[1].maxPax).toBe(30);

    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    expect(S.houses[0].maxPax).toBe(55);
    expect(S.houses[1].maxPax).toBe(30);
  });

  it("enforces MAX_TK = 1 ticket cap and initial 80/100 fuel", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    expect(S.houses[0].fuel).toBe(80);
    expect(MAXF).toBe(100);
    expect(MAX_TK).toBe(1);

    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);

    expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "tk", amount: 1 }).ok).toBe(true);
    expect(S.houses[0].tk).toBe(1);
    expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "tk", amount: 1 }).ok).toBe(false);
    expect(S.houses[0].tk).toBe(1);

    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "LAX" }, t0 + 3100).ok).toBe(true);
    expect(S.houses[0].tk).toBe(0);
    expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "tk", amount: 1 }).ok).toBe(true);
    expect(S.houses[0].tk).toBe(1);
  });

  it("enforces MAX_PAX = 50 across auto-board, manual board, and clashes", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    expect(S.dur).toBe(360);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dests = ["SYD", "JFK"];

    // Auto-board caps at 50 and leaves excess at airport
    S.houses[0].at = "DEL";
    S.houses[0].pax = 30;
    S.houses[0].picked = false;
    S.pool.DEL = 35;
    advanceGame(S, t0 + 3000, zeroRng);
    expect(S.houses[0].pax).toBe(MAX_PAX);
    expect(Math.floor(S.pool.DEL)).toBe(15);

    // Manual board rejects when full
    expect(applyAction(S, "staff", { type: "board", house: 0 }).ok).toBe(false);

    // Clash caps winners at 50 and leaves remainder in pool
    S.houses[1].at = "BKK";
    S.houses[1].tk = 1;
    S.houses[1].fuel = 80;
    S.houses[1].pax = 30;
    applyAction(S, "staff", { type: "fly", house: 1, to: "DEL" }, t0 + 3100);
    advanceGame(S, t0 + 3100 + FLIGHT_MS, zeroRng);
    expect(S.clashes.length).toBe(1);

    for (let i = 0; i < 9; i++) applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 1 });
    advanceGame(S, t0 + 3100 + FLIGHT_MS + CLASH_MS, zeroRng);

    expect(S.clashes).toEqual([]);
    expect(S.houses[0].pax).toBe(MAX_PAX);
    expect(S.houses[1].pax).toBeLessThanOrEqual(MAX_PAX);
    expect(S.pool.DEL).toBeGreaterThan(0);
  });

  it("supports 7 sessions and carries over only money and fuel across sessions", () => {
    expect(SESSIONS.map((s) => s.id)).toEqual(["demo", "s1", "s2", "s3", "s4", "s5", "s6"]);
    const s1 = createInitialState(10_000, zeroRng, { sessionId: "s1" });
    s1.houses[0].money = 2400;
    s1.houses[0].fuel = 42;
    s1.houses[0].pax = 25;
    s1.houses[0].tk = 1;
    s1.houses[0].maxPax = 47;
    s1.houses[0].at = "PEK";

    const carry = extractCarryHouses(s1);
    const s2 = createInitialState(20_000, zeroRng, { sessionId: "s2", carryHouses: carry });
    expect(s2.sessionId).toBe("s2");
    expect(s2.houses[0].money).toBe(2400);
    expect(s2.houses[0].fuel).toBe(42);
    expect(s2.houses[0].pax).toBe(0);
    expect(s2.houses[0].tk).toBe(0);
    expect(s2.houses[0].maxPax).toBe(MAX_PAX);
    expect(s2.houses[0].at).toBe(STARTS[0]);
    expect(s2.houses[0].skills).toEqual([]);
  });

  it("gates skills to Session 3, 4, and Demo and executes all 3 skills without spoiling traps", () => {
    const t0 = 10_000;
    const s1 = createInitialState(t0, zeroRng, { sessionId: "s1" });
    expect(applyAction(s1, "staff", { type: "grantSkill", house: 0, skill: "warp" }, t0).ok).toBe(false);
    expect(applyAction(s1, "staff", { type: "skillEvent", skill: "warp", text: "Quest" }, t0).ok).toBe(false);

    const s3 = createInitialState(t0, zeroRng, { sessionId: "s3" });
    applyAction(s3, "staff", { type: "start" }, t0);
    advanceGame(s3, t0 + 3000, zeroRng);
    s3.dests = ["TYO", "JFK"];

    // Team cannot grant skills; staff can broadcast event and grant skills
    expect(applyAction(s3, "team", { type: "grantSkill", house: 0, skill: "warp" }, t0).ok).toBe(false);
    expect(applyAction(s3, "staff", { type: "skillEvent", skill: "warp", text: "Win the mini quiz!" }, t0).ok).toBe(true);
    expect(packState(s3).ev).toEqual({ skill: "warp", text: "Win the mini quiz!" });

    // Skill 1: Skywarp Express (instant warp to nearest Landmark, 0 fuel/ticket)
    s3.houses[0].at = "BKK";
    s3.houses[0].pax = 10;
    s3.houses[0].fuel = 35;
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 0, skill: "warp" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 0, skill: "warp" }, t0 + 3100).ok).toBe(true);
    expect(s3.houses[0].at).toBe("TYO");
    expect(s3.houses[0].fuel).toBe(35);
    expect(s3.houses[0].money).toBe(10 * FARE);
    expect(s3.houses[0].skills).toEqual([]);
    expect(packState(s3, t0 + 3100).fx.some((f) => f.type === "warp" && f.to === "TYO")).toBe(true);

    // Skill 2: Skyjack Bomb (steal all passengers during clash, capped at MAX_PAX)
    s3.houses[1].at = "DEL";
    s3.houses[1].pax = 20;
    s3.houses[2].at = "DEL";
    s3.houses[2].pax = 15;
    s3.pool.DEL = 10;
    s3.clashes = [{ at: "DEL", taps: { 1: 0, 2: 0 }, end: t0 + 10_000 }];
    s3.pool.DEL = 85;
    s3.houses[1].pax = 0;
    s3.houses[2].pax = 0;
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 1, skill: "hijack" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 1, skill: "hijack" }, t0 + 4000).ok).toBe(true);
    expect(s3.clashes).toEqual([]);
    expect(s3.houses[1].pax).toBe(MAX_PAX);
    expect(s3.pool.DEL).toBe(85 - MAX_PAX);
    expect(packState(s3, t0 + 4000).fx.some((f) => f.type === "hijack" && f.take === MAX_PAX)).toBe(true);

    // Skill 3: Phantom Snare (hidden from packState, halves next rival's passengers at Landmark and emits trap fx)
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 2, skill: "trap" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 2, skill: "trap" }, t0 + 4100).ok).toBe(true);
    const snap = packState(s3, t0 + 4100);
    expect(snap.trap).toBeUndefined();
    expect(snap.fx.some((f) => f.type === "trap")).toBe(false);

    // Caster landing on TYO does NOT trigger own trap
    s3.houses[2].at = "PEK";
    s3.houses[2].tk = 1;
    s3.houses[2].fuel = 80;
    s3.houses[2].pax = 10;
    applyAction(s3, "staff", { type: "fly", house: 2, to: "TYO" }, t0 + 4200);
    advanceGame(s3, t0 + 4200 + FLIGHT_MS, zeroRng);
    expect(s3.houses[2].money).toBe(10 * FARE);
    expect(s3.trap).toBeTruthy();

    // Rival landing on TYO triggers hidden trap, loses half onboard passengers, and emits trap fx
    s3.houses[3].at = "PEK";
    s3.houses[3].tk = 1;
    s3.houses[3].fuel = 80;
    s3.houses[3].pax = 10;
    applyAction(s3, "staff", { type: "fly", house: 3, to: "TYO" }, t0 + 6000);
    advanceGame(s3, t0 + 6000 + FLIGHT_MS, zeroRng);
    expect(s3.houses[3].money).toBe(5 * FARE);
    expect(s3.trap).toBeNull();
    expect(packState(s3, t0 + 6000 + FLIGHT_MS).fx.some((f) => f.type === "trap" && f.lost === 5)).toBe(true);
  });

  it("starts with 0 passengers at all airports and 2 equidistant fair destinations", () => {
    const S = createInitialState(10_000, zeroRng);
    expect(Object.values(S.pool).every((v) => v === 0)).toBe(true);
    const snap = packState(S, 10_000);
    expect(snap.ds.length).toBe(2);
    expect(new Set(snap.ds).size).toBe(2);
    for (const h of S.houses) {
      expect(snap.ds).not.toContain(h.at);
    }
  });

  it("marks current round as last round and ends instead of starting a new mission", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);
    const initialDests = [...S.dests];

    const res = applyAction(S, "staff", { type: "setLastRound", lastRound: true }, startAt + 1000);
    expect(res.ok).toBe(true);
    expect(S.lastRound).toBe(true);
    expect(S.ended).toBe(false);

    // Advance past round duration: should end & pause rather than rotating destinations
    advanceGame(S, startAt + S.dur * 1000, zeroRng);
    expect(S.ended).toBe(true);
    expect(S.paused).toBe(true);
    expect(S.dests).toEqual(initialDests);
    expect(packState(S, startAt + S.dur * 1000 + 5000).tl).toBe(0);
    expect(packState(S, startAt + S.dur * 1000 + 5000).ended).toBe(true);

    // Player actions are blocked once ended
    S.houses[0].tk = 1;
    const flyRes = applyAction(S, "team", { type: "fly", house: 0, to: "LAX" }, startAt + S.dur * 1000 + 5000);
    expect(flyRes.ok).toBe(false);
  });

  it("runs simultaneous clashes at different airports and joins a 3rd plane mid-clash", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);
    S.dests = ["SYD", "JFK"];

    // Clash 1 at DEL (House 0 & 1)
    S.houses[0].at = "DEL";
    S.houses[0].fresh = false;
    S.houses[1].at = "DEL";
    S.houses[1].fresh = true;
    S.pool.DEL = 30;

    // Clash 2 at CAI (House 3 & 4) at the same time
    S.houses[3].at = "CAI";
    S.houses[3].fresh = false;
    S.houses[4].at = "CAI";
    S.houses[4].fresh = true;
    S.pool.CAI = 20;

    advanceGame(S, startAt + 100, zeroRng);
    expect(S.clashes.length).toBe(2);
    expect(S.clashes.map((c) => c.at).sort()).toEqual(["CAI", "DEL"]);
    expect(packState(S, startAt + 100).cs.length).toBe(2);

    // Flying away during an active clash is blocked
    S.houses[0].tk = 1;
    S.houses[0].fuel = 80;
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "BKK" }, startAt + 200).ok).toBe(false);

    // House 2 flies into DEL late mid-clash with 6 pax and joins the 3-way clash (extending end time)
    S.houses[2].at = "BKK";
    S.houses[2].tk = 1;
    S.houses[2].fuel = 80;
    S.houses[2].pax = 6;
    applyAction(S, "staff", { type: "fly", house: 2, to: "DEL" }, startAt + 5000);
    advanceGame(S, startAt + 5000 + FLIGHT_MS, zeroRng);

    const delClash = S.clashes.find((c) => c.at === "DEL");
    expect(Object.keys(delClash.taps).map(Number).sort()).toEqual([0, 1, 2]);
    expect(S.houses[2].pax).toBe(0);
    expect(S.pool.DEL).toBeGreaterThanOrEqual(36);

    // Taps go strictly to each house's own clash
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 1 });
    applyAction(S, "team", { type: "tap", house: 2 });
    applyAction(S, "team", { type: "tap", house: 3 });
    applyAction(S, "team", { type: "tap", house: 3 });
    applyAction(S, "team", { type: "tap", house: 4 });

    // CAI clash finishes first at startAt + 100 + CLASH_MS
    advanceGame(S, startAt + 100 + CLASH_MS, zeroRng);
    expect(S.clashes.length).toBe(1);
    expect(S.clashes[0].at).toBe("DEL");
    expect(S.houses[3].pax).toBeGreaterThan(S.houses[4].pax);

    // DEL 3-way clash finishes cleanly at its extended end
    advanceGame(S, delClash.end, zeroRng);
    expect(S.clashes).toEqual([]);
    expect(S.houses[0].pax).toBeGreaterThanOrEqual(12);
    expect(S.houses[1].pax).toBeGreaterThanOrEqual(12);
    expect(S.houses[2].pax).toBeGreaterThanOrEqual(12);
  });

  it("runs 60s skill auction with bid validation, tie-break, payout, and revokeSkill", () => {
    const t0 = 10_000;
    const s1 = createInitialState(t0, zeroRng, { sessionId: "s1" });
    expect(applyAction(s1, "staff", { type: "startAuction", skill: "warp" }, t0).ok).toBe(false);

    const S = createInitialState(t0, zeroRng, { sessionId: "s3" });
    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);

    S.houses[0].money = 1200;
    S.houses[1].money = 1500;
    S.houses[2].money = 2000;
    S.houses[2].skills = ["warp"]; // already owns warp

    expect(applyAction(S, "staff", { type: "startAuction", skill: "warp", dur: 60 }, startAt).ok).toBe(true);
    expect(S.auction.end).toBe(startAt + AUCTION_MS);

    // Bid validation: positive, <= money, > previous bid, not already owned
    expect(applyAction(S, "team", { type: "bid", house: 0, amount: 0 }, startAt + 100).ok).toBe(false);
    expect(applyAction(S, "team", { type: "bid", house: 0, amount: 1500 }, startAt + 100).ok).toBe(false);
    expect(applyAction(S, "team", { type: "bid", house: 2, amount: 500 }, startAt + 100).ok).toBe(false);

    // House 0 bids 800 first, House 1 ties at 800 later -> House 0 wins tie-break
    expect(applyAction(S, "team", { type: "bid", house: 0, amount: 800 }, startAt + 200).ok).toBe(true);
    expect(applyAction(S, "team", { type: "bid", house: 0, amount: 700 }, startAt + 300).ok).toBe(false);
    expect(applyAction(S, "team", { type: "bid", house: 1, amount: 800 }, startAt + 400).ok).toBe(true);

    // Expire auction -> House 0 wins, pays 800, gets warp; House 1 keeps 1500; Gold Event pops up
    advanceGame(S, startAt + AUCTION_MS, zeroRng);
    expect(S.auction.result).toEqual({ winner: 0, amount: 800, endedAt: startAt + AUCTION_MS });
    expect(S.houses[0].money).toBe(400);
    expect(S.houses[1].money).toBe(1500);
    expect(S.houses[0].skills).toContain("warp");
    expect(packState(S, startAt + AUCTION_MS).au.result.winner).toBe(0);
    expect(S.skillEvent).toMatchObject({ skill: "warp", house: 0, source: "auction", amount: 800 });

    // Clears auction banner & gold winner event after AUCTION_RESULT_MS
    advanceGame(S, startAt + AUCTION_MS + AUCTION_RESULT_MS, zeroRng);
    expect(S.auction).toBeNull();
    expect(S.skillEvent).toBeNull();

    // Staff can end or cancel an auction early and revoke a skill
    expect(applyAction(S, "staff", { type: "startAuction", skill: "hijack" }, startAt + 70_000).ok).toBe(true);
    expect(applyAction(S, "team", { type: "bid", house: 1, amount: 500 }, startAt + 71_000).ok).toBe(true);
    expect(applyAction(S, "staff", { type: "cancelAuction" }, startAt + 72_000).ok).toBe(true);
    expect(S.auction).toBeNull();
    expect(S.houses[1].money).toBe(1500);

    expect(applyAction(S, "staff", { type: "startAuction", skill: "trap" }, startAt + 73_000).ok).toBe(true);
    expect(applyAction(S, "team", { type: "bid", house: 1, amount: 600 }, startAt + 74_000).ok).toBe(true);
    expect(applyAction(S, "staff", { type: "endAuction" }, startAt + 75_000).ok).toBe(true);
    expect(S.houses[1].money).toBe(900);
    expect(S.houses[1].skills).toContain("trap");
    expect(S.skillEvent).toMatchObject({ skill: "trap", house: 1, source: "auction", amount: 600 });

    // Direct grant also pops up Gold Event and auto-clears after AUCTION_RESULT_MS
    expect(applyAction(S, "staff", { type: "grantSkill", house: 3, skill: "hijack" }, startAt + 76_000).ok).toBe(true);
    expect(S.skillEvent).toMatchObject({ skill: "hijack", house: 3, source: "grant" });
    advanceGame(S, startAt + 76_000 + AUCTION_RESULT_MS, zeroRng);
    expect(S.skillEvent).toBeNull();

    expect(applyAction(S, "staff", { type: "revokeSkill", house: 1, skill: "trap" }, startAt + 82_000).ok).toBe(true);
    expect(S.houses[1].skills).not.toContain("trap");
  });

  it("places Phantom Snare at any chosen airport and includes victims in Skyjack Bomb fx", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng, { sessionId: "s3" });
    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);
    S.dests = ["SYD", "JFK"];

    // Place Phantom Snare at non-destination DEL
    applyAction(S, "staff", { type: "grantSkill", house: 0, skill: "trap" }, startAt);
    expect(applyAction(S, "team", { type: "useSkill", house: 0, skill: "trap", at: "DEL" }, startAt + 100).ok).toBe(true);
    expect(S.trap).toEqual({ at: "DEL", by: 0 });

    // House 1 flies BKK -> DEL with 12 pax; trap halves to 6 on arrival
    S.houses[1].at = "BKK";
    S.houses[1].tk = 1;
    S.houses[1].fuel = 80;
    S.houses[1].pax = 12;
    applyAction(S, "team", { type: "fly", house: 1, to: "DEL" }, startAt + 200);
    advanceGame(S, startAt + 200 + FLIGHT_MS, zeroRng);
    expect(S.houses[1].pax).toBe(6);
    expect(S.trap).toBeNull();

    // Skyjack Bomb during clash reports victim house IDs in fx
    S.houses[2].at = "BKK";
    S.houses[2].tk = 1;
    S.houses[2].fuel = 80;
    S.houses[2].pax = 4;
    S.pool.DEL = 20;
    applyAction(S, "team", { type: "fly", house: 2, to: "DEL" }, startAt + 2000);
    advanceGame(S, startAt + 2000 + FLIGHT_MS, zeroRng);
    expect(S.clashes.length).toBe(1);

    applyAction(S, "staff", { type: "grantSkill", house: 2, skill: "hijack" }, startAt + 4000);
    expect(applyAction(S, "team", { type: "useSkill", house: 2, skill: "hijack" }, startAt + 4100).ok).toBe(true);
    const hFx = packState(S, startAt + 4100).fx.find((f) => f.type === "hijack");
    expect(hFx.victims).toEqual([1]);
  });

  it("gates Attack Jet to Session 5/Demo, disables normal boarding, unlocks infinite cap, and steals on clash", () => {
    const t0 = 10_000;
    const s4 = createInitialState(t0, zeroRng, { sessionId: "s4" });
    expect(applyAction(s4, "staff", { type: "setJet", house: 0 }, t0).ok).toBe(false);

    const S = createInitialState(t0, zeroRng, { sessionId: "s5" });
    expect(applyAction(S, "staff", { type: "setJet", house: 0, enabled: true }, t0).ok).toBe(true);
    expect(S.houses[0].jet).toBe(true);
    expect(packState(S, t0).h[0].maxPax).toBeNull();

    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);
    S.dests = ["SYD", "JFK"];

    // Attack Jet cannot auto-board or manual-board from airports
    S.houses[0].at = "BKK";
    S.houses[0].tk = 1;
    S.houses[0].fuel = 80;
    S.pool.DEL = 30;
    applyAction(S, "team", { type: "fly", house: 0, to: "DEL" }, startAt + 100);
    advanceGame(S, startAt + 100 + FLIGHT_MS, zeroRng);
    expect(S.houses[0].pax).toBe(0);
    expect(applyAction(S, "staff", { type: "board", house: 0 }, startAt + 2000).ok).toBe(false);

    // Rival House 1 parked at DEL with 80 pax (above standard 50 cap); Jet steals ALL 80 with no tap clash
    S.houses[0].at = "BKK";
    S.houses[0].tk = 1;
    S.houses[0].fuel = 80;
    S.houses[1].at = "DEL";
    S.houses[1].pax = 80;
    S.houses[1].fresh = false;
    applyAction(S, "team", { type: "fly", house: 0, to: "DEL" }, startAt + 2500);
    advanceGame(S, startAt + 2500 + FLIGHT_MS, zeroRng);

    expect(S.clashes).toEqual([]);
    expect(S.houses[0].pax).toBe(80);
    expect(S.houses[1].pax).toBe(0);
    const jFx = packState(S, startAt + 2500 + FLIGHT_MS).fx.find((f) => f.type === "jet-steal");
    expect(jFx).toMatchObject({ house: 0, take: 80, victims: [1] });
  });

  it("runs Santa Clash with Option B weighted targeting, 100 taps win, and 50% pax loss on timeout", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng, { sessionId: "s3" });
    applyAction(S, "staff", { type: "start" }, t0);
    const startAt = t0 + 3000;
    advanceGame(S, startAt, zeroRng);
    S.dests = ["SYD", "JFK"];
    expect(S.nextSantaAt).toBe(startAt + SANTA_INTERVAL_MIN_MS);

    // Give different money ranks and passengers; verify Option B picks rank 1 (House 4) at rng=0, and anti-repeat skips it
    S.houses[4].money = 5000;
    S.houses[4].at = "DEL";
    S.houses[4].pax = 20;
    S.houses[4].picked = true;
    S.houses[2].money = 3000;
    S.houses[2].at = "BKK";
    S.houses[2].pax = 16;
    S.houses[2].picked = true;
    S.houses[0].money = 100;
    S.houses[0].at = "CAI";
    S.houses[0].pax = 10;
    S.houses[0].picked = true;

    // House 1 has 0 pax, House 3 is flying -> ineligible
    S.houses[1].at = "PEK";
    S.houses[1].pax = 0;
    S.houses[3].fly = { from: "LOS", to: "CAI", t0: startAt, t1: startAt + 1600 };
    S.houses[3].pax = 15;

    const first = pickSantaTarget(S, () => 0);
    expect(first.id).toBe(4);
    S.lastSantaHouse = 4;
    const second = pickSantaTarget(S, () => 0);
    expect(second.id).toBe(2);

    // Auto-trigger at nextSantaAt
    S.lastSantaHouse = null;
    advanceGame(S, startAt + SANTA_INTERVAL_MIN_MS, zeroRng);
    expect(S.santaClash).toBeTruthy();
    expect(S.santaClash.house).toBe(4);
    expect(S.santaClash.target).toBe(SANTA_CLASH_TARGET);
    expect(S.santaClash.end).toBe(startAt + SANTA_INTERVAL_MIN_MS + SANTA_CLASH_MS);

    // Flying during Santa Clash is blocked
    S.houses[4].tk = 1;
    S.houses[4].fuel = 80;
    expect(applyAction(S, "team", { type: "fly", house: 4, to: "BKK" }, startAt + SANTA_INTERVAL_MIN_MS + 500).ok).toBe(false);

    // Timeout with < 100 taps -> loses 50% passengers (20 -> 10)
    applyAction(S, "team", { type: "tap", house: 4 }, startAt + SANTA_INTERVAL_MIN_MS + 1000);
    advanceGame(S, startAt + SANTA_INTERVAL_MIN_MS + SANTA_CLASH_MS, zeroRng);
    expect(S.santaClash).toBeNull();
    expect(S.houses[4].pax).toBe(10);
    expect(packState(S, startAt + SANTA_INTERVAL_MIN_MS + SANTA_CLASH_MS).fx.some((f) => f.type === "santa-lose" && f.lost === 10)).toBe(true);

    // Staff configures target=15, durSec=10 and manually triggers on House 2; completing 15 taps defends all 16 pax
    expect(applyAction(S, "staff", { type: "setSantaCfg", target: 15, durSec: 10 }, startAt + 90_000).ok).toBe(true);
    expect(applyAction(S, "staff", { type: "triggerSanta", house: 2 }, startAt + 90_100).ok).toBe(true);
    expect(S.santaClash.house).toBe(2);
    for (let i = 0; i < 15; i++) {
      applyAction(S, "team", { type: "tap", house: 2 }, startAt + 90_200 + i * 20);
    }
    expect(S.santaClash).toBeNull();
    expect(S.houses[2].pax).toBe(16);
    expect(packState(S, startAt + 90_600).fx.some((f) => f.type === "santa-win" && f.house === 2)).toBe(true);
  });

  it("controls OBS leaderboard reveal state (auto, step, all, reset) for staff/host only", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    expect(S.lbReveal).toEqual({ mode: "idle", count: 0, ts: 0 });
    expect(packState(S, t0).lbReveal).toEqual({ mode: "idle", count: 0, ts: 0 });

    // Team cannot control leaderboard announcement
    expect(applyAction(S, "team", { type: "setLeaderboard", action: "auto" }, t0 + 100).ok).toBe(false);

    // Step reveal increments 1 -> 2 -> ... -> 6 and caps at house count
    expect(applyAction(S, "staff", { type: "setLeaderboard", action: "step" }, t0 + 200).ok).toBe(true);
    expect(S.lbReveal).toEqual({ mode: "step", count: 1, ts: t0 + 200 });
    expect(applyAction(S, "staff", { type: "setLeaderboard", action: "step" }, t0 + 300).ok).toBe(true);
    expect(S.lbReveal).toEqual({ mode: "step", count: 2, ts: t0 + 300 });

    // Show all reveals all houses
    expect(applyAction(S, "host", { type: "setLeaderboard", action: "all" }, t0 + 400).ok).toBe(true);
    expect(S.lbReveal).toEqual({ mode: "step", count: 6, ts: t0 + 400 });

    // Step past max caps at 6
    expect(applyAction(S, "staff", { type: "setLeaderboard", action: "step" }, t0 + 450).ok).toBe(true);
    expect(S.lbReveal.count).toBe(6);

    // Auto mode triggers full reveal with timestamp
    expect(applyAction(S, "staff", { type: "setLeaderboard", action: "auto" }, t0 + 500).ok).toBe(true);
    expect(S.lbReveal).toEqual({ mode: "auto", count: 6, ts: t0 + 500 });

    // Reset returns to idle
    expect(applyAction(S, "staff", { type: "setLeaderboard", action: "reset" }, t0 + 600).ok).toBe(true);
    expect(S.lbReveal).toEqual({ mode: "idle", count: 0, ts: t0 + 600 });

    // normalizeState sanitizes legacy/corrupted lbReveal
    const legacy = { ...S, lbReveal: { mode: "bogus", count: 99, ts: "bad" } };
    normalizeState(legacy);
    expect(legacy.lbReveal).toEqual({ mode: "idle", count: 6, ts: 0 });
  });
});
