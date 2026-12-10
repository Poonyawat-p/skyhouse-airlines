import { describe, expect, it } from "vitest";
import { BIZ, CLASH_MS, FARE, FLIGHT_MS, MAXF, calcFuelFromTimer, cost } from "../public/shared.js";
import { advanceGame, applyAction, createInitialState, packState } from "../src/game.js";

const zeroRng = () => 0;

describe("Skyhouse game engine", () => {
  it("pays FARE and BIZ correctly on arrival at destination", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dest = "PEK";
    const h = S.houses[0]; // starts at BKK
    h.at = "BKK";
    h.tk = 2;
    h.fuel = 80;
    h.biz = 3;
    h.pax = 10;

    const flyRes = applyAction(S, "team", { type: "fly", house: 0, to: "PEK" }, t0 + 100);
    expect(flyRes.ok).toBe(true);
    expect(h.tk).toBe(1);
    expect(h.fuel).toBe(80 - cost("BKK", "PEK"));

    advanceGame(S, t0 + 100 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("PEK");
    expect(h.pax).toBe(0);
    expect(h.money).toBe(3 * BIZ + 7 * FARE);
  });

  it("boots passengers off when fuel drops to 0 on arrival", () => {
    const t0 = 10_000;
    const S = createInitialState(t0, zeroRng);
    applyAction(S, "staff", { type: "start" }, t0);
    advanceGame(S, t0 + 3000, zeroRng);
    S.dest = "PEK";
    const h = S.houses[0];
    h.at = "BKK";
    h.tk = 1;
    h.fuel = 1; // intentionally low (< cost), allowed to launch per game rules
    h.pax = 5;
    const beforePool = S.pool.DEL;

    applyAction(S, "team", { type: "fly", house: 0, to: "DEL" }, t0 + 100);
    expect(h.fuel).toBe(0);

    advanceGame(S, t0 + 100 + FLIGHT_MS, zeroRng);
    expect(h.at).toBe("DEL");
    expect(h.pax).toBe(0);
    expect(Math.floor(S.pool.DEL)).toBe(Math.floor(beforePool) + 5);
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

    applyAction(S, "team", { type: "fly", house: 1, to: "DEL" }, t0 + 100);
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
    expect(applyAction(S, "team", { type: "fly", house: 0, to: "DEL" }, t0 + 5000).ok).toBe(false);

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

  it("calculates fuel reward from 10-second blind timer accurately", () => {
    expect(calcFuelFromTimer(10)).toBe(20);
    expect(calcFuelFromTimer(6)).toBe(12);
    expect(calcFuelFromTimer(14)).toBe(12);
    expect(calcFuelFromTimer(8.5)).toBe(17);
    expect(calcFuelFromTimer(0)).toBe(0);
    expect(calcFuelFromTimer(20)).toBe(0);
  });
});
