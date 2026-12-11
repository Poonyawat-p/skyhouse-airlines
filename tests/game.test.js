import { describe, expect, it } from "vitest";
import {
  BIZ,
  CLASH_MS,
  FARE,
  FLIGHT_MS,
  MAXF,
  MAX_PAX,
  MAX_TK,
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
  packState,
} from "../src/game.js";

const zeroRng = () => 0;

describe("Skyhouse game engine", () => {
  it("pays uniform FARE rate for all passengers on arrival at destination", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dest = "PEK";
    const h = S.houses[0]; // starts at BKK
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
    S.dest = "SYD";
    const h = S.houses[0]; // starts at BKK
    expect(h.maxPax).toBe(40);

    // Upgrade capacity +1 multiple times with no upper limit
    for (let i = 0; i < 5; i++) {
      expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "cap", amount: 1 }).ok).toBe(true);
    }
    expect(h.maxPax).toBe(45);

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
    S.dest = "PEK";
    S.houses[0].at = "BKK";
    S.houses[0].tk = 1;
    S.houses[0].fuel = 80;
    S.houses[0].pax = 10;

    // Team (#play) can now choose destination and fly
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "PEK" }, t0 + 3100).ok).toBe(true);
    advanceGame(S, t0 + 3100 + FLIGHT_MS, zeroRng);
    expect(S.houses[0].money).toBe(3 * BIZ + 7 * FARE);

    // Spawn respects maxWait = 12
    advanceGame(S, t0 + 120_000, zeroRng);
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
    S.dest = "PEK";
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
    S.dest = "SYD";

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
    expect(S.clash).toBeTruthy();
    expect(S.clash.at).toBe("DEL");
    expect(S.houses[0].pax).toBe(0);
    expect(S.houses[1].pax).toBe(0);

    // Tap 3 times for house 0, 1 time for house 1
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 1 });

    advanceGame(S, t0 + 100 + FLIGHT_MS + CLASH_MS, zeroRng);
    expect(S.clash).toBeNull();
    expect(S.houses[0].pax).toBeGreaterThan(S.houses[1].pax);
    expect(S.houses[0].pax + S.houses[1].pax).toBeGreaterThanOrEqual(24);
  });

  it("awards 0 passengers when nobody taps during clash", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dest = "SYD";
    S.houses[0].at = "DEL";
    S.houses[1].at = "DEL";
    S.houses[1].fresh = true;
    S.pool.DEL = 10;

    advanceGame(S, t0 + 10, zeroRng);
    expect(S.clash).toBeTruthy();

    advanceGame(S, t0 + 10 + CLASH_MS, zeroRng);
    expect(S.clash).toBeNull();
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
    S.dest = "CAI";
    S.houses[0].at = "CAI";
    S.houses[0].fresh = true;
    S.houses[1].at = "CAI";
    S.houses[1].fresh = true;

    applyAction(S, "staff", { type: "newMission" }, t0 + 1000, () => 0.5);
    expect(S.dest).not.toBe("CAI");
    advanceGame(S, t0 + 1200, () => 0.5);
    expect(S.clash).toBeNull();
  });

  it("runs 3-second countdown before starting and resets back to unstarted state", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    expect(S.started).toBe(false);
    expect(advanceGame(S, t0 + 5000, zeroRng)).toBe(false);
    S.houses[0].tk = 1;
    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "DEL" }, t0 + 5000).ok).toBe(false);

    expect(applyAction(S, "staff", { type: "start" }, t0 + 6000).ok).toBe(true);
    expect(S.started).toBe(false);
    expect(S.countdownEnd).toBe(t0 + 9000);
    expect(advanceGame(S, t0 + 8000, zeroRng)).toBe(false);

    expect(advanceGame(S, t0 + 9000, zeroRng)).toBe(true);
    expect(S.started).toBe(true);
    expect(S.countdownEnd).toBeNull();
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "DEL" }, t0 + 9100).ok).toBe(true);

    expect(applyAction(S, "staff", { type: "reset" }, t0 + 10_000).ok).toBe(true);
    expect(S.started).toBe(false);
    expect(S.countdownEnd).toBeNull();
    expect(S.houses[0].tk).toBe(0);
  });

  it("calculates fuel reward from 10-second blind timer accurately (0 if > 10s)", () => {
    expect(calcFuelFromTimer(10)).toBe(20);
    expect(calcFuelFromTimer(6)).toBe(12);
    expect(calcFuelFromTimer(8.5)).toBe(17);
    expect(calcFuelFromTimer(0)).toBe(0);
    expect(calcFuelFromTimer(10.01)).toBe(0);
    expect(calcFuelFromTimer(14)).toBe(0);
    expect(calcFuelFromTimer(20)).toBe(0);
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

    expect(applyAction(S, "staff", { type: "fly", house: 0, to: "DEL" }, t0 + 3100).ok).toBe(true);
    expect(S.houses[0].tk).toBe(0);
    expect(applyAction(S, "staff", { type: "grant", house: 0, kind: "tk", amount: 1 }).ok).toBe(true);
    expect(S.houses[0].tk).toBe(1);
  });

  it("enforces MAX_PAX = 40 across auto-board, manual board, and clashes", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dest = "SYD";

    // Auto-board caps at 40 and leaves excess at airport
    S.houses[0].at = "DEL";
    S.houses[0].pax = 30;
    S.houses[0].picked = false;
    S.pool.DEL = 25;
    advanceGame(S, t0 + 3000, zeroRng);
    expect(S.houses[0].pax).toBe(MAX_PAX);
    expect(Math.floor(S.pool.DEL)).toBe(15);

    // Manual board rejects when full
    expect(applyAction(S, "staff", { type: "board", house: 0 }).ok).toBe(false);

    // Clash caps winners at 40 and leaves remainder in pool
    S.houses[1].at = "BKK";
    S.houses[1].tk = 1;
    S.houses[1].fuel = 80;
    S.houses[1].pax = 30;
    applyAction(S, "staff", { type: "fly", house: 1, to: "DEL" }, t0 + 3100);
    advanceGame(S, t0 + 3100 + FLIGHT_MS, zeroRng);
    expect(S.clash).toBeTruthy();

    for (let i = 0; i < 9; i++) applyAction(S, "team", { type: "tap", house: 0 });
    applyAction(S, "team", { type: "tap", house: 1 });
    advanceGame(S, t0 + 3100 + FLIGHT_MS + CLASH_MS, zeroRng);

    expect(S.clash).toBeNull();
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
    s3.dest = "TYO";

    // Team cannot grant skills; staff can broadcast event and grant skills
    expect(applyAction(s3, "team", { type: "grantSkill", house: 0, skill: "warp" }, t0).ok).toBe(false);
    expect(applyAction(s3, "staff", { type: "skillEvent", skill: "warp", text: "Win the mini quiz!" }, t0).ok).toBe(true);
    expect(packState(s3).ev).toEqual({ skill: "warp", text: "Win the mini quiz!" });

    // Skill 1: Skywarp Express (instant warp to Landmark, 0 fuel/ticket)
    s3.houses[0].at = "BKK";
    s3.houses[0].pax = 10;
    s3.houses[0].fuel = 35;
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 0, skill: "warp" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 0, skill: "warp" }, t0 + 3100).ok).toBe(true);
    expect(s3.houses[0].at).toBe("TYO");
    expect(s3.houses[0].fuel).toBe(35);
    expect(s3.houses[0].money).toBe(10 * FARE);
    expect(s3.houses[0].skills).toEqual([]);

    // Skill 2: Skyjack Bomb (steal all passengers during clash, capped at MAX_PAX)
    s3.houses[1].at = "DEL";
    s3.houses[1].pax = 20;
    s3.houses[2].at = "DEL";
    s3.houses[2].pax = 15;
    s3.pool.DEL = 10;
    s3.clash = { at: "DEL", taps: { 1: 0, 2: 0 }, end: t0 + 10_000 };
    s3.pool.DEL = 45;
    s3.houses[1].pax = 0;
    s3.houses[2].pax = 0;
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 1, skill: "hijack" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 1, skill: "hijack" }, t0 + 4000).ok).toBe(true);
    expect(s3.clash).toBeNull();
    expect(s3.houses[1].pax).toBe(MAX_PAX);
    expect(s3.pool.DEL).toBe(5);

    // Skill 3: Phantom Snare (hidden from packState, halves next rival's passengers at Landmark)
    expect(applyAction(s3, "staff", { type: "grantSkill", house: 2, skill: "trap" }, t0).ok).toBe(true);
    expect(applyAction(s3, "team", { type: "useSkill", house: 2, skill: "trap" }, t0 + 4100).ok).toBe(true);
    const snap = packState(s3);
    expect(snap.trap).toBeUndefined();

    // Caster landing on TYO does NOT trigger own trap
    s3.houses[2].at = "PEK";
    s3.houses[2].tk = 1;
    s3.houses[2].fuel = 80;
    s3.houses[2].pax = 10;
    applyAction(s3, "staff", { type: "fly", house: 2, to: "TYO" }, t0 + 4200);
    advanceGame(s3, t0 + 4200 + FLIGHT_MS, zeroRng);
    expect(s3.houses[2].money).toBe(10 * FARE);
    expect(s3.trap).toBeTruthy();

    // Rival landing on TYO triggers hidden trap and loses half onboard passengers before payout
    s3.houses[3].at = "PEK";
    s3.houses[3].tk = 1;
    s3.houses[3].fuel = 80;
    s3.houses[3].pax = 10;
    applyAction(s3, "staff", { type: "fly", house: 3, to: "TYO" }, t0 + 6000);
    advanceGame(s3, t0 + 6000 + FLIGHT_MS, zeroRng);
    expect(s3.houses[3].money).toBe(5 * FARE);
    expect(s3.trap).toBeNull();
  });
});
