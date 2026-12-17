import {
  AP,
  BIZ,
  CAP_COLORS,
  CAP_FLASH_MS,
  COL,
  DEFAULT_DUR,
  E,
  G,
  MAXF,
  MAX_PAX,
  MAX_TK,
  ROLES,
  SESSIONS,
  SKILLS,
  bez,
  calcFuelFromTimer,
  cost,
  ctrl,
  fl,
  getSessionMeta,
  isWrap,
  nb,
} from "./shared.js";
import { IC, WORLD_PATH } from "./mapdata.js";
import {
  playAuctionStartSfx,
  playClashSfx,
  playCountdown,
  playEventAlertSfx,
  playFinalTickSfx,
  playGameEndSfx,
  playHijackSfx,
  playLaunchSequence,
  playSantaLoseSfx,
  playSantaStartSfx,
  playSantaWinSfx,
  playTestSfx,
  playTrapHitSfx,
  playWarpSfx,
  setMuted,
  setVolume,
  unlockAudio,
} from "./sfx.js";

const getDests = (s) => (Array.isArray(s?.ds) && s.ds.length ? s.ds : s?.d ? [s.d] : []);

const SVG_NS = "http://www.w3.org/2000/svg";
const PLANE_PATH =
  "M44 0L28-5H8L-12-38H-24L-16-5H-34L-44-16H-52L-46-3-50 0-46 3-52 16H-44L-34 5H-16L-24 38H-12L8 5H28Z";
const JET_PATH =
  "M52 0L24-7L4-7L-18-38L-26-38L-14-10L-34-10L-46-22L-52-22L-44-5L-50 0L-44 5L-52 22L-46 22L-34 10L-14 10L-26 38L-18 38L4 7L24 7Z";

const GEAR_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>`;

const urlParams = new URLSearchParams(location.search);
const hashPlayMatch = location.hash.match(/^#play(?:-([1-6]))?$/);
const hashStaffMatch = location.hash.match(/^#staff(?:-(tk|fuel|cap))?$/);
const paramHouse = Number(urlParams.get("house"));
const forcedHouse =
  hashPlayMatch?.[1]
    ? Number(hashPlayMatch[1]) - 1
    : Number.isInteger(paramHouse) && paramHouse >= 1 && paramHouse <= 6
      ? paramHouse - 1
      : null;
const paramTable = urlParams.get("table") === "biz" ? "cap" : urlParams.get("table");
const forcedTable = hashStaffMatch?.[1] || (paramTable && ROLES[paramTable] ? paramTable : null);

const role =
  hashPlayMatch || (forcedHouse !== null && location.hash === "")
    ? "team"
    : hashStaffMatch || (forcedTable !== null && location.hash === "")
      ? "staff"
      : location.hash === "#control" || location.hash === "#skills"
        ? "control"
        : location.hash === "#leaderboard"
          ? "leaderboard"
          : "host";
const wsRole = role === "control" ? "staff" : role === "leaderboard" ? "team" : role;
document.body.classList.toggle("play", role === "team");
document.body.classList.toggle("staff", role === "staff");
document.body.classList.toggle("control", role === "control");
document.body.classList.toggle("leaderboard", role === "leaderboard");
document.body.classList.toggle("lobby", role === "host");
addEventListener("hashchange", () => location.reload());

const room = urlParams.get("room") || "main";
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const app = {
  state: null,
  sel: 0,
  myHouse: null,
  staffRole: null,
  skillHouse: 0,
  skillEvSelect: "warp",
  skillEvText: "",
  auctionSkill: "warp",
  auctionDur: 60,
  controlMsg: "",
  staffMsg: "",
  fuelGame: { house: 0, phase: "idle", t0: 0, last: null },
  capGame: { house: 0, phase: "idle", seq: [], flashIdx: -1, picked: [], timer: null, last: null },
  teamErr: "",
  conn: "connecting",
  clockOffset: 0,
  ws: null,
  reconnectMs: 500,
  seenFx: new Set(),
  fxBannerTimer: null,
  localClashKey: "",
  localTaps: 0,
  pendingFly: null,
  trapAp: "",
  bidDraft: "",
  lastBidAuctionId: null,
  teamSc: false,
  lastTeamKey: "",
  lastStaffKey: "",
  lastControlKey: "",
  lbTimers: [],
  lbRevealedSet: new Set(),
  lbLastTrigger: "",
  lbStageBuilt: false,
};

try {
  if (forcedHouse !== null) {
    app.myHouse = forcedHouse;
  } else {
    const savedH = localStorage.getItem("skh");
    if (savedH !== null && savedH !== "") app.myHouse = Number(savedH);
  }
  if (forcedTable !== null) {
    app.staffRole = forcedTable;
  } else {
    let savedR = localStorage.getItem("skr");
    if (savedR === "biz") savedR = "cap";
    if (savedR && ROLES[savedR]) app.staffRole = savedR;
  }
} catch {
  // Ignore storage errors
}

function serverNow() {
  return Date.now() + app.clockOffset;
}

function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function send(msg) {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
    showToast("Reconnecting to server...");
    return false;
  }
  app.ws.send(JSON.stringify(msg));
  return true;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

// Persistent SVG renderer: builds world map once, updates only dynamic attributes.
function createMapRenderer(svg, { interactiveTip = false, onAirportClick, onPlaneClick, onBlankClick }) {
  svg.innerHTML = "";
  const clipId = `clip-${svg.id || Math.random().toString(36).slice(2, 7)}`;
  const defs = svgEl("defs");
  const cp = svgEl("clipPath", { id: clipId });
  cp.append(svgEl("rect", { x: 0, y: 0, width: 1400, height: 691 }));
  defs.append(cp);

  const stage = svgEl("g", { transform: "translate(52 34.5) scale(0.9)" });
  const edgesGroup = svgEl("g", { class: "map-live", "clip-path": `url(#${clipId})` });
  const landmarksGroup = svgEl("g", { class: "map-landmarks" });
  const nodesGroup = svgEl("g");
  const planesGroup = svgEl("g", { class: "map-live" });

  const fxGroup = svgEl("g", { class: "fx-layer" });
  stage.append(
    defs,
    svgEl("path", {
      d: WORLD_PATH,
      fill: "#1d4d8c",
      stroke: "#3a74b8",
      "stroke-width": "1",
      "stroke-linejoin": "round",
    }),
    edgesGroup,
    landmarksGroup,
    nodesGroup,
    planesGroup,
    fxGroup
  );
  svg.append(stage);

  const TOP_LABELS = new Set(["DRW", "REK"]);
  const edgeEls = [];
  const placedPills = [];
  const pillsGroup = svgEl("g", { class: "map-live" });
  stage.insertBefore(pillsGroup, nodesGroup);

  function minClearance(pt) {
    let best = Infinity;
    for (const ap of AP) {
      best = Math.min(best, Math.hypot(pt.x - ap.x, pt.y - ap.y) - 26);
      const labelY = TOP_LABELS.has(ap.c) ? ap.y - 38 : ap.y + 49;
      const dx = Math.abs(pt.x - ap.x);
      const dy = pt.y - labelY;
      const boxDist = Math.max(dx - 60, Math.abs(dy) - 22);
      best = Math.min(best, boxDist < 0 ? boxDist * 4 : Math.hypot(Math.max(0, dx - 56), Math.max(0, Math.abs(dy) - 20)));
    }
    for (const q of placedPills) {
      best = Math.min(best, Math.hypot(pt.x - q.x, pt.y - q.y) - 30);
    }
    return best;
  }

  for (const [a, b] of E) {
    const wrap = isWrap(a, b);
    let d;
    if (wrap) {
      const pa = G[a];
      const pb = G[b];
      const left = pa.x < pb.x ? pa : pb;
      const right = pa.x < pb.x ? pb : pa;
      const c1 = ctrl(left.c, right.c);
      d = `M${left.x} ${left.y}Q${c1.x} ${c1.y} ${right.x - 1400} ${right.y} M${right.x} ${right.y}Q${c1.x + 1400} ${c1.y} ${left.x + 1400} ${left.y}`;
    } else {
      const c = ctrl(a, b);
      const pa = G[a];
      const pb = G[b];
      d = `M${pa.x} ${pa.y}Q${c.x} ${c.y} ${pb.x} ${pb.y}`;
    }
    const line = svgEl("path", {
      d,
      fill: "none",
      stroke: "#7fa6dc",
      "stroke-width": "2",
      "stroke-dasharray": "7 7",
      opacity: ".7",
      class: "edge-line",
    });

    // Pick curve position furthest from airport circles/labels and other cost pills.
    const tList = wrap ? [0.12, 0.88, 0.16, 0.84, 0.22, 0.78] : [0.5, 0.4, 0.6, 0.32, 0.68, 0.24, 0.76];
    let m = bez(a, b, tList[0]);
    let bestScore = -Infinity;
    for (const t of tList) {
      const cand = bez(a, b, t);
      if (cand.x < 26 || cand.x > 1374) continue;
      const score = minClearance(cand);
      if (score > bestScore) {
        bestScore = score;
        m = cand;
      }
    }
    placedPills.push(m);

    const pill = svgEl("rect", {
      x: m.x - 16,
      y: m.y - 10.5,
      width: 32,
      height: 21,
      rx: 10.5,
      fill: "#06152e",
      opacity: ".9",
    });
    const txt = svgEl("text", {
      x: m.x,
      y: m.y,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      fill: "#ffb81c",
      "font-size": "13.7",
      "font-weight": "700",
    });
    txt.textContent = String(cost(a, b));
    edgesGroup.append(line);
    pillsGroup.append(pill, txt);
    edgeEls.push({ a, b, line });
  }

  // Two pulsing ring elements moved to active destinations without resetting SMIL animate.
  const pulses = [0, 1].map(() => {
    const p = svgEl("circle", {
      cx: 0,
      cy: 0,
      r: 30,
      fill: "none",
      stroke: "#ffb81c",
      "stroke-width": "3",
      visibility: "hidden",
      class: "map-live",
    });
    p.innerHTML =
      '<animate attributeName="r" values="22;42;22" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;.2;1" dur="1.6s" repeatCount="indefinite"/>';
    nodesGroup.append(p);
    return p;
  });

  const nodeEls = {};
  for (const a of AP) {
    const g = svgEl("g", { class: "node", "data-ap": a.c });
    const hit = svgEl("circle", { cx: a.x, cy: a.y, r: 30, fill: "transparent" });
    const ring = svgEl("circle", {
      cx: a.x,
      cy: a.y,
      r: 28,
      fill: "none",
      stroke: "#eef3f9",
      "stroke-width": "2.5",
      "stroke-dasharray": "4 4",
      visibility: "hidden",
      class: "ap-ring",
    });
    const dot = svgEl("circle", {
      cx: a.x,
      cy: a.y,
      r: 14,
      fill: "#8fb0dc",
      stroke: "#eef3f9",
      "stroke-width": "4",
      class: "ap-dot",
    });
    const top = TOP_LABELS.has(a.c);
    const code = svgEl("text", {
      x: a.x,
      y: top ? a.y - 45 : a.y + 39,
      "text-anchor": "middle",
      fill: "#eef3f9",
      "font-size": "21.1",
      "font-weight": "700",
      class: "ap-lbl",
    });
    code.textContent = a.c;
    const wait = svgEl("text", {
      x: a.x,
      y: top ? a.y - 24 : a.y + 60,
      "text-anchor": "middle",
      fill: "#ffb81c",
      "font-size": "17.9",
      "font-weight": "700",
      class: "ap-lbl map-live",
    });
    g.append(hit, ring, dot, code, wait);
    nodesGroup.append(g);
    nodeEls[a.c] = { g, ring, dot, wait, can: false };

    if (IC[a.c]) {
      const lmWrap = svgEl("g", { transform: `translate(${a.x} ${a.y - 24}) scale(0.72)` });
      const lm = svgEl("g", { class: "lm-icon" });
      lm.innerHTML = IC[a.c];
      lmWrap.append(lm);
      landmarksGroup.append(lmWrap);
    }

    if (interactiveTip) {
      g.addEventListener("pointerenter", (ev) => showTip(a.c, ev));
      g.addEventListener("pointermove", (ev) => moveTip(ev));
      g.addEventListener("pointerleave", hideTip);
    }
  }

  // Track tap vs drag so mobile map panning doesn't trigger accidental flights.
  let downPos = null;
  svg.addEventListener("pointerdown", (e) => {
    downPos = { x: e.clientX, y: e.clientY, t: Date.now() };
  });
  svg.addEventListener("pointerup", (e) => {
    if (!downPos) return;
    const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    const dt = Date.now() - downPos.t;
    downPos = null;
    if (dist > 12 || dt > 600) return;

    const planeEl = e.target.closest?.("[data-plane]");
    if (planeEl && onPlaneClick) {
      onPlaneClick(Number(planeEl.dataset.plane));
      return;
    }
    const apEl = e.target.closest?.("[data-ap]");
    if (apEl && onAirportClick) {
      onAirportClick(apEl.dataset.ap);
      return;
    }
    if (onBlankClick) onBlankClick();
  });

  const planeEls = COL.map((col, i) => {
    const g = svgEl("g", { class: "plane-g", "data-plane": i });
    const p = svgEl("path", {
      d: PLANE_PATH,
      fill: col,
      stroke: "#06152e",
      "stroke-width": "3",
      "stroke-linejoin": "round",
    });
    g.append(p);
    planesGroup.append(g);
    return g;
  });

  function showTip(code, ev) {
    const tip = $("#map-tip");
    if (!tip || !app.state) return;
    const s = app.state;
    const sel = s.h[app.sel];
    const isDest = getDests(s).includes(code);
    const can = !sel.fly && nb(sel.at).includes(code);
    const fuelTxt = can ? ` · fuel ${cost(sel.at, code)}` : "";
    tip.innerHTML = `<b>${esc(G[code].n)}</b> (${code}) · ${
      isDest ? "DESTINATION" : `${s.p[code] ?? 0} waiting`
    }${fuelTxt}`;
    tip.hidden = false;
    moveTip(ev);
  }

  function moveTip(ev) {
    const tip = $("#map-tip");
    const wrap = svg.parentElement;
    if (!tip || tip.hidden || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    tip.style.left = `${Math.min(rect.width - 180, Math.max(8, ev.clientX - rect.left + 12))}px`;
    tip.style.top = `${Math.max(8, ev.clientY - rect.top - 36)}px`;
  }

  function hideTip() {
    const tip = $("#map-tip");
    if (tip) tip.hidden = true;
  }

  function syncStaticState(s, focusHouseId) {
    const active = s.h[focusHouseId];
    const go = active && !active.fly ? nb(active.at) : [];
    const dests = getDests(s);
    pulses.forEach((p, idx) => {
      const destAp = G[dests[idx]];
      if (destAp) {
        p.setAttribute("cx", String(destAp.x));
        p.setAttribute("cy", String(destAp.y));
        p.setAttribute("visibility", "visible");
      } else {
        p.setAttribute("visibility", "hidden");
      }
    });

    for (const edge of edgeEls) {
      const isReach =
        active &&
        !active.fly &&
        ((edge.a === active.at && go.includes(edge.b)) ||
          (edge.b === active.at && go.includes(edge.a)));
      edge.line.classList.toggle("reach", Boolean(isReach));
    }

    for (const a of AP) {
      const el = nodeEls[a.c];
      const isDest = dests.includes(a.c);
      const can = go.includes(a.c);
      el.can = can;
      el.dot.setAttribute("r", isDest ? "18" : "14");
      el.dot.setAttribute("fill", isDest ? "#ffb81c" : "#8fb0dc");
      el.ring.setAttribute("visibility", can ? "visible" : "hidden");
      const label = isDest ? "" : `${s.p[a.c] ?? 0} waiting`;
      if (el.wait.textContent !== label) el.wait.textContent = label;
    }
  }

  function syncPlanes(s, focusHouseId, now) {
    for (let i = 0; i < s.h.length; i++) {
      const h = s.h[i];
      let x = 0;
      let y = 0;
      let hd = 0;
      if (h.fly) {
        const t = Math.max(0, Math.min(1, (now - h.fly.t0) / (h.fly.t1 - h.fly.t0)));
        const p = fl(h.fly.from, h.fly.to, t);
        x = p.x;
        y = p.y;
        hd = p.h;
      } else {
        const a = G[h.at];
        const parked = s.h.filter((q) => !q.fly && q.at === h.at);
        const k = parked.indexOf(h);
        x = a.x + (k - (parked.length - 1) / 2) * 40;
        y = a.y;
      }
      const g = planeEls[i];
      const pathEl = g.querySelector("path");
      const wantPath = h.jet ? JET_PATH : PLANE_PATH;
      if (pathEl && pathEl.getAttribute("d") !== wantPath) pathEl.setAttribute("d", wantPath);
      g.classList.toggle("plane-jet", Boolean(h.jet));
      g.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${hd.toFixed(1)}) scale(${h.jet ? ".66" : ".6"})`);
      const isFocus = i === focusHouseId;
      g.style.filter = isFocus
        ? "drop-shadow(0 0 6px #fff) drop-shadow(0 0 14px #fff)"
        : h.jet
          ? "drop-shadow(0 0 8px #ff5a36)"
          : "";
      g.setAttribute("opacity", isFocus ? "1" : ".85");
    }
  }

  function triggerMapFx(fx) {
    const g = svgEl("g", { class: `map-fx map-fx-${fx.type}` });
    if (fx.type === "warp" && G[fx.from] && G[fx.to]) {
      const p = G[fx.from];
      const q = G[fx.to];
      const angDeg = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
      const beam = svgEl("path", {
        d: `M${p.x} ${p.y}L${q.x} ${q.y}`,
        fill: "none",
        stroke: "#38bdf8",
        "stroke-width": "10",
        "stroke-linecap": "round",
        class: "fx-warp-beam",
      });
      const r1 = svgEl("circle", { cx: p.x, cy: p.y, r: 24, fill: "none", stroke: "#fb923c", "stroke-width": "6", class: "fx-ring" });
      const r2 = svgEl("circle", { cx: q.x, cy: q.y, r: 28, fill: "none", stroke: "#fef08a", "stroke-width": "7", class: "fx-ring" });
      const r3 = svgEl("circle", { cx: q.x, cy: q.y, r: 18, fill: "rgba(56,189,248,.32)", stroke: "#38bdf8", "stroke-width": "5", class: "fx-ring fx-delay" });
      const rocket = svgEl("g", { transform: `translate(${p.x} ${p.y}) rotate(${angDeg.toFixed(1)}) scale(1.65)` });
      rocket.append(
        svgEl("polygon", { points: "-48,-12 -96,0 -48,12", fill: "#ff5a36", opacity: ".92" }),
        svgEl("polygon", { points: "-48,-6 -80,0 -48,6", fill: "#fef08a" }),
        svgEl("path", { d: PLANE_PATH, fill: "#38bdf8", stroke: "#ffffff", "stroke-width": "3.5", "stroke-linejoin": "round" })
      );
      rocket.animate?.(
        [
          { transform: `translate(${p.x}px, ${p.y}px) rotate(${angDeg.toFixed(1)}deg) scale(1.45)` },
          { transform: `translate(${q.x}px, ${q.y}px) rotate(${angDeg.toFixed(1)}deg) scale(1.95)` },
        ],
        { duration: 920, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" }
      );
      const lbl = svgEl("text", { x: q.x, y: q.y - 44, "text-anchor": "middle", fill: "#7dd3fc", "font-size": "24", "font-weight": "900", class: "fx-float" });
      lbl.textContent = "⚡🚀 SKYWARP!";
      g.append(beam, r1, r2, r3, rocket, lbl);
    } else if ((fx.type === "hijack" || fx.type === "jet-steal") && G[fx.at]) {
      const p = G[fx.at];
      const isJet = fx.type === "jet-steal";
      const r1 = svgEl("circle", { cx: p.x, cy: p.y, r: 22, fill: "rgba(255,90,54,.38)", stroke: "#ff5a36", "stroke-width": "6", class: "fx-ring" });
      const r2 = svgEl("circle", { cx: p.x, cy: p.y, r: 12, fill: "none", stroke: "#ffb81c", "stroke-width": "5", class: "fx-ring fx-delay" });
      g.append(r1, r2);
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI) / 6;
        const sx = p.x + Math.cos(ang) * 84;
        const sy = p.y + Math.sin(ang) * 84;
        const orb = svgEl("circle", { cx: sx.toFixed(1), cy: sy.toFixed(1), r: "6", fill: i % 2 ? "#ffb81c" : "#ff6b5e" });
        orb.animate?.(
          [
            { cx: sx.toFixed(1), cy: sy.toFixed(1), opacity: 1, r: 7 },
            { cx: String(p.x), cy: String(p.y), opacity: 0.1, r: 2 },
          ],
          { duration: 900, delay: (i % 3) * 80, easing: "cubic-bezier(0.55, 0, 1, 0.45)", fill: "forwards" }
        );
        g.append(orb);
      }
      const lbl = svgEl("text", { x: p.x, y: p.y - 42, "text-anchor": "middle", fill: "#ff8a65", "font-size": "22", "font-weight": "900", class: "fx-float" });
      lbl.textContent = `${isJet ? "🛩️ RAIDED" : "💣 STOLEN ALL"} +${fx.take} PAX`;
      g.append(lbl);
    } else if (fx.type === "trap" && G[fx.at]) {
      const p = G[fx.at];
      const r1 = svgEl("circle", { cx: p.x, cy: p.y, r: 18, fill: "rgba(192,132,252,.28)", stroke: "#c084fc", "stroke-width": "5", class: "fx-ring" });
      const r2 = svgEl("circle", { cx: p.x, cy: p.y, r: 12, fill: "none", stroke: "#f43f5e", "stroke-width": "5", class: "fx-ring fx-delay" });
      g.append(r1, r2);
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const x2 = p.x + Math.cos(ang) * 56;
        const y2 = p.y + Math.sin(ang) * 56;
        g.append(svgEl("line", { x1: p.x, y1: p.y, x2, y2, stroke: "#c084fc", "stroke-width": "2.5", class: "fx-web" }));
      }
      for (const rad of [20, 36, 52]) {
        g.append(svgEl("circle", { cx: p.x, cy: p.y, r: rad, fill: "none", stroke: "#e879f9", "stroke-width": "2", "stroke-dasharray": "6 5", class: "fx-web" }));
      }
      const lbl = svgEl("text", { x: p.x, y: p.y - 44, "text-anchor": "middle", fill: "#fda4af", "font-size": "22", "font-weight": "900", class: "fx-float" });
      lbl.textContent = `🕸️ SNARED! -${fx.lost}`;
      g.append(lbl);
    } else if (fx.type === "trap-arm" && G[fx.at]) {
      const p = G[fx.at];
      const r = svgEl("circle", { cx: p.x, cy: p.y, r: 22, fill: "none", stroke: "#c084fc", "stroke-width": "4", "stroke-dasharray": "5 4", class: "fx-ring" });
      g.append(r);
    }
    fxGroup.append(g);
    setTimeout(() => g.remove(), 2200);
  }

  function setSelectedAp(code) {
    for (const [c, el] of Object.entries(nodeEls)) {
      el.g.classList.toggle("pop", c === code);
    }
  }

  function setStarted() {}

  return { syncStaticState, syncPlanes, triggerMapFx, setSelectedAp, setStarted };
}

const hostMap =
  role === "host"
    ? createMapRenderer($("#map"), {
        interactiveTip: true,
        onPlaneClick: (id) => {
          app.sel = id;
          renderHost();
        },
      })
    : null;

const teamMap =
  role === "team"
    ? createMapRenderer($("#tmapsvg"), {
        interactiveTip: false,
        onBlankClick: () => {
          if (app.pendingFly) {
            app.pendingFly = null;
            teamMap?.setSelectedAp(null);
          }
        },
        onAirportClick: (code) => {
          if (app.myHouse === null || !app.state) return;
          const h = app.state.h[app.myHouse];
          if (!h || h.fly || !nb(h.at).includes(code)) {
            app.pendingFly = null;
            teamMap?.setSelectedAp(null);
            return;
          }
          if (app.pendingFly !== code) {
            app.pendingFly = code;
            teamMap?.setSelectedAp(code);
            return;
          }
          app.pendingFly = null;
          teamMap?.setSelectedAp(null);
          const need = cost(h.at, code);
          if (h.tk < 1) {
            app.teamErr = "Need a ticket from Ticket table first";
            renderTeam();
            return;
          }
          if (h.fuel < need) {
            app.teamErr = `Not enough fuel (need ${need}, have ${h.fuel})`;
            renderTeam();
            return;
          }
          app.teamErr = "";
          send({ type: "fly", house: app.myHouse, to: code });
        },
      })
    : null;

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function getTimerLeft(s) {
  if (!s) return 0;
  if (!s.started || s.paused) return s.tl;
  return Math.max(0, s.dur - (serverNow() - s.t0) / 1000);
}

let lastCdDigit = null;
let prevStarted = null;
let prevEnded = null;
let lastTickSec = null;
let prevSantaId = null;
let prevAuctionId = null;
let prevClashKeys = new Set();
let prevSkillEvKey = null;
function renderCountdown() {
  if (role !== "host") return;
  const cdEl = $("#cd-ov");
  const s = app.state;
  if (!s || s.started || !s.countdownEnd) {
    cdEl.hidden = true;
    lastCdDigit = null;
    return;
  }
  const rem = Math.max(1, Math.min(3, Math.ceil((s.countdownEnd - serverNow()) / 1000)));
  cdEl.hidden = false;
  if (rem !== lastCdDigit) {
    lastCdDigit = rem;
    cdEl.innerHTML = `<div class="cd-sub">Cleared for Takeoff</div><div class="cd-stage"><div class="cd-ring"></div><div class="cd-num">${rem}</div></div>`;
    playCountdown(rem);
  }
}

function getAuctionLeft(s) {
  const au = s?.au;
  if (!au || au.result) return 0;
  if (s.paused) return Math.max(0, au.t / 1000);
  return Math.max(0, (au.end - serverNow()) / 1000);
}

function getAuctionRanking(s, au) {
  const bids = au?.bids || {};
  return s.h
    .map((h) => ({
      h,
      amount: Number(bids[h.id]?.amount) || 0,
      ts: Number(bids[h.id]?.ts) || Infinity,
    }))
    .sort((a, b) => b.amount - a.amount || a.ts - b.ts || a.h.id - b.h.id);
}

function syncAuctionChart(container, s, au) {
  if (!container) return;
  const ranked = getAuctionRanking(s, au);
  const maxAmt = Math.max(1, ranked[0]?.amount || 0);
  const rowH = 44;
  container.style.height = `${ranked.length * rowH}px`;
  for (let idx = 0; idx < ranked.length; idx++) {
    const { h, amount } = ranked[idx];
    let row = container.querySelector(`[data-hid="${h.id}"]`);
    if (!row) {
      row = document.createElement("div");
      row.className = "au-row";
      row.dataset.hid = String(h.id);
      row.innerHTML = `<span class="au-rank"></span>
        <span class="hbadge" style="background:${h.col}">${h.id + 1}</span>
        <div class="au-bar-wrap">
          <div class="au-meta"><span class="au-name">${esc(h.name)}</span><b class="au-amt"></b></div>
          <div class="au-bar"><i style="background:${h.col}"></i></div>
        </div>`;
      container.append(row);
    }
    row.style.transform = `translateY(${idx * rowH}px)`;
    row.classList.toggle("leader", idx === 0 && amount > 0);
    row.classList.toggle("zero", amount === 0);
    const rk = row.querySelector(".au-rank");
    if (rk) rk.textContent = amount > 0 ? `#${idx + 1}` : "-";
    const am = row.querySelector(".au-amt");
    if (am) am.textContent = `$${amount}`;
    const bar = row.querySelector(".au-bar i");
    if (bar) bar.style.width = `${amount > 0 ? Math.max(6, Math.round((amount / maxAmt) * 100)) : 0}%`;
  }
}

function renderHostAuction(s) {
  const box = $("#auction-hud");
  if (!box) return;
  const au = s?.au;
  const def = au ? SKILLS[au.skill] : null;
  if (!au || !def) {
    box.hidden = true;
    box.dataset.auKey = "";
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  if (au.result) {
    const rKey = `res:${au.id}:${au.result.winner}:${au.result.amount}`;
    if (box.dataset.auKey !== rKey) {
      box.dataset.auKey = rKey;
      const winH = au.result.winner !== null ? s.h[au.result.winner] : null;
      box.innerHTML = `<div class="au-win">
        <div class="au-win-tag">🔨 AUCTION CLOSED</div>
        <div class="au-win-skill">${def.icon} ${esc(def.name)}</div>
        ${
          winH
            ? `<div class="au-win-name"><span class="hbadge" style="background:${winH.col}">${winH.id + 1}</span>${esc(
                winH.name
              )} won for <b>$${au.result.amount}</b>!</div>`
            : `<div class="au-win-name">No bids placed</div>`
        }
      </div>`;
    }
    return;
  }
  const liveKey = `live:${au.id}`;
  if (box.dataset.auKey !== liveKey) {
    box.dataset.auKey = liveKey;
    box.innerHTML = `<div class="au-head">
      <div><small>🔨 LIVE SKILL AUCTION</small><b>${def.icon} ${esc(def.name)}</b></div>
      <span class="au-tm" id="au-tl">${fmtTime(getAuctionLeft(s))}</span>
    </div>
    <div class="au-chart" id="au-host-chart"></div>`;
  }
  const tl = $("#au-tl");
  const left = getAuctionLeft(s);
  if (tl) {
    tl.textContent = fmtTime(left);
    tl.classList.toggle("hot", !s.paused && left <= 10);
  }
  syncAuctionChart($("#au-host-chart"), s, au);
}

function renderHost() {
  const s = app.state;
  const started = Boolean(s?.started);
  document.body.classList.toggle("lobby", !started);
  document.body.classList.toggle("live-map", started);
  if (s) {
    if (s.audio) {
      setMuted(Boolean(s.audio.muted));
      setVolume(s.audio.volume ?? 0.8);
    }
    if (prevStarted === false && started) playLaunchSequence();
    prevStarted = started;
    if (prevEnded === false && s.ended) playGameEndSfx();
    prevEnded = Boolean(s.ended);
  }
  renderCountdown();
  renderHostAuction(s);
  if (!s || !started) {
    $("#ov").hidden = true;
    lastTickSec = null;
    prevSantaId = null;
    prevAuctionId = null;
    prevClashKeys = new Set();
    prevSkillEvKey = null;
    renderHostSkillEvent(s);
    return;
  }
  const left = getTimerLeft(s);
  const ceilLeft = Math.ceil(left);
  if (!s.paused && !s.ended && ceilLeft > 0 && ceilLeft <= 10 && ceilLeft !== lastTickSec) {
    lastTickSec = ceilLeft;
    playFinalTickSfx();
  } else if (ceilLeft > 10 || s.ended) {
    lastTickSec = null;
  }

  // Host-only Clash (Crash) SFX when a new airport clash starts
  const curClashes = Array.isArray(s.cs) ? s.cs : [];
  const nextClashKeys = new Set(curClashes.map((c) => c.k || c.at));
  let hasNewClash = false;
  for (const k of nextClashKeys) {
    if (!prevClashKeys.has(k)) {
      hasNewClash = true;
      break;
    }
  }
  if (hasNewClash) playClashSfx();
  prevClashKeys = nextClashKeys;

  // Host-only Special Event Popup SFX
  const evKey = s.ev ? `${s.ev.skill || ""}:${s.ev.text || ""}` : null;
  if (evKey && evKey !== prevSkillEvKey) {
    playEventAlertSfx();
  }
  prevSkillEvKey = evKey;

  // Host-only Santa Clash SFX (start only; win/lose handled in processSkillFx)
  const scId = s.sc?.id || null;
  if (scId && scId !== prevSantaId) {
    prevSantaId = scId;
    playSantaStartSfx();
  } else if (!scId) {
    prevSantaId = null;
  }

  // Host-only Live Auction SFX (start gavel only; close gavel handled in processSkillFx)
  const auId = s.au?.id || null;
  if (auId && !s.au.result && auId !== prevAuctionId) {
    prevAuctionId = auId;
    playAuctionStartSfx();
  } else if (!auId) {
    prevAuctionId = null;
  }
  const sessMeta = getSessionMeta(s.sid);
  const sb = $("#sess-badge");
  if (sb) {
    sb.hidden = false;
    sb.className = `badge ${sessMeta.isDemo ? "warn" : "live"}`;
    sb.textContent = sessMeta.label;
  }

  const dests = getDests(s);
  $("#dest").textContent = dests.join(" / ");
  $("#destn").textContent = dests.map((c) => G[c]?.n || c).join(" · ");
  $("#tl").textContent = fmtTime(left);
  $("#timer-lbl").textContent = s.ended
    ? "ROUND ENDED"
    : s.paused
      ? "PAUSED"
      : s.lastRound
        ? "FINAL ROUND"
        : "New destination in";
  $("#timer").classList.toggle("hot", !s.paused && (left < 30 || Boolean(s.lastRound)));

  hostMap.syncStaticState(s, app.sel);
  hostMap.syncPlanes(s, app.sel, s.paused ? s.t0 + (s.dur - s.tl) * 1000 : serverNow());

  $("#lb").innerHTML = `<table class="sb"><tr><th>House</th><th>Money</th><th>Pax</th><th>Fuel</th><th>Biz</th></tr>${[...s.h]
    .sort((a, b) => b.money - a.money)
    .map(
      (x) =>
        `<tr class="${x.id === app.sel ? "sel-row" : ""}" data-a="sel" data-v="${x.id}" style="cursor:pointer">
          <td><span class="hbadge" style="background:${x.col}">${x.id + 1}</span>${esc(x.name)}${x.jet ? " 🛩️" : ""}</td>
          <td class="m">$${x.money}</td>
          <td><b>${x.pax}/${x.jet ? "∞" : (x.maxPax ?? MAX_PAX)}</b></td>
          <td><div class="fb"><i style="width:${Math.min(100, x.fuel)}%;background:${
            x.fuel < 25 ? "#ff6b5e" : "#46d9a0"
          }"></i></div>${x.fuel}</td>
          <td>${x.biz || 0}</td>
        </tr>`
    )
    .join("")}</table>`;

  $("#hlog").innerHTML = s.lg.map((l) => `<div>${esc(l)}</div>`).join("");

  renderHostOverlay(s);
  renderHostSkillEvent(s);
}

function renderHostSkillEvent(s) {
  const el = $("#skill-ev");
  if (!el) return;
  const ev = s?.ev;
  const def = ev ? SKILLS[ev.skill] : null;
  const hasClash = (Array.isArray(s?.cs) && s.cs.length > 0) || Boolean(s?.c) || Boolean(s?.sc);
  if (!s || hasClash || !ev || !def) {
    el.hidden = true;
    el.dataset.k = "";
    return;
  }
  const key = JSON.stringify(ev);
  el.hidden = false;
  if (el.dataset.k !== key) {
    el.dataset.k = key;
    const isWinner = ev.house !== undefined && ev.house !== null && s.h[ev.house];
    if (isWinner) {
      const h = s.h[ev.house];
      const badge = ev.source === "auction" ? "🔨 AUCTION WINNER 🔨" : "✨ SKILL UNLOCKED ✨";
      const sub =
        ev.source === "auction"
          ? `Won the skill auction for $${ev.amount}!`
          : "Awarded directly by Control Tower!";
      el.innerHTML = `<div class="skill-ev-frame">
        <div class="skill-ev-inner">
          <div class="skill-ev-badge">${badge}</div>
          <div class="skill-ev-winner" style="border-color:${h.col};box-shadow:0 0 28px ${h.col}55">
            <span class="hbadge" style="background:${h.col}">${h.id + 1}</span>
            <span>${esc(h.name)}</span>
          </div>
          <div class="skill-ev-reward">${def.icon} ${esc(def.name)}</div>
          <div class="skill-ev-sub">${esc(sub)}</div>
        </div>
      </div>`;
    } else {
      el.innerHTML = `<div class="skill-ev-frame">
        <div class="skill-ev-inner">
          <div class="skill-ev-badge">✨ Special Skill Event ✨</div>
          <div class="skill-ev-reward">${def.icon} ${esc(def.name)}</div>
          <div class="skill-ev-text">${esc(ev.text)}</div>
          <div class="skill-ev-sub">Complete this special challenge to unlock the skill on your team screen</div>
        </div>
      </div>`;
    }
  }
}

function buildClashCardBody(c, s) {
  const n = c.i.length;
  let arenaHtml = "";
  if (n >= 3) {
    const startDeg = n === 4 ? -135 : -90;
    arenaHtml = `<div class="arena-poly">
      <div class="boom">CLASH!</div>
      ${c.i
        .map((id, j) => {
          const x = s.h[id];
          const deg = startDeg + (j * 360) / n;
          const rad = (deg * Math.PI) / 180;
          const left = 50 + Math.cos(rad) * 37;
          const top = 50 + Math.sin(rad) * 37;
          const rot = deg + 180;
          return `<button class="pl poly-pl" style="--c:${x.col};left:${left.toFixed(2)}%;top:${top.toFixed(
            2
          )}%" data-a="tap" data-v="${id}"><div class="pw"><svg viewBox="-60 -42 120 84" style="transform:rotate(${rot.toFixed(
            1
          )}deg)"><path d="${PLANE_PATH}" fill="${x.col}" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg></div><b data-ovc="${
            c.k
          }:${id}">${c.taps[id] ?? 0}</b><span>${esc(x.name)}</span></button>`;
        })
        .join("")}
    </div>`;
  } else {
    arenaHtml = `<div class="arena">${c.i
      .map((id, j) => {
        const x = s.h[id];
        return `${j === 1 ? '<div class="boom">CLASH!</div>' : ""}<button class="pl ${
          j % 2 ? "r" : ""
        }" style="--c:${x.col}" data-a="tap" data-v="${id}"><div class="pw"><svg viewBox="-60 -42 120 84"><path d="${PLANE_PATH}" fill="${
          x.col
        }" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg></div><b data-ovc="${c.k}:${id}">${
          c.taps[id] ?? 0
        }</b><span>${esc(x.name)}</span></button>`;
      })
      .join("")}</div>`;
  }
  return `<h2>Planes clash at ${esc(G[c.at].n)}!</h2>
    <div class="sub">Tap your plane as fast as you can to win the passengers</div>
    <div class="tm" data-ovt="${c.k}"></div>
    ${arenaHtml}
    <div class="ovp" data-ovp="${c.k}"></div>`;
}

function buildSantaArenaHtml(sc, x, isTeam = false) {
  const countAttr = isTeam ? `id="tcnt"` : `data-sct="${sc.k}"`;
  const tapAttrs = isTeam ? "" : `data-a="tap" data-v="${x.id}"`;
  const tag = isTeam ? "div" : "button";
  const countVal = isTeam ? app.localTaps : (sc.taps ?? 0);
  return `<div class="arena santa-arena">
    <div class="pl santa-pl santa-swoop"><div class="pw">${SANTA_SLEIGH_SVG}</div><b>🎅</b><span>Santa Claus</span></div>
    <div class="boom santa-boom santa-impact">HO HO!</div>
    <${tag} class="pl r plane-swoop" style="--c:${x.col}" ${tapAttrs}><div class="pw"><svg viewBox="-60 -42 120 84"><path d="${
      x.jet ? JET_PATH : PLANE_PATH
    }" fill="${x.col}" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg></div><b ${countAttr}>${countVal}</b><span>${esc(
      x.name
    )}</span></${tag}>
  </div>`;
}

function buildSantaCardBody(sc, s) {
  const x = s.h[sc.house];
  const pct = Math.min(100, Math.round(((sc.taps || 0) / Math.max(1, sc.target)) * 100));
  return `<h2>🎅 SANTA CLASH at ${esc(G[sc.at].n)}!</h2>
    <div class="sub">${esc(x.name)} must tap <b>${sc.target}x</b> in time or lose <b>50%</b> passengers!</div>
    <div class="tm" data-ovt="${sc.k}"></div>
    ${buildSantaArenaHtml(sc, x, false)}
    <div class="sc-prog"><i data-scp="${sc.k}" style="width:${pct}%"></i><span data-scl="${sc.k}">${sc.taps ?? 0} / ${
      sc.target
    } taps</span></div>`;
}

function renderHostOverlay(s) {
  const ov = $("#ov");
  const cs = Array.isArray(s.cs) ? s.cs : s.c ? [s.c] : [];
  const sc = s.sc || null;
  const totalCards = cs.length + (sc ? 1 : 0);
  if (totalCards === 0) {
    ov.hidden = true;
    ov.classList.remove("multi");
    ov.innerHTML = "";
    return;
  }
  ov.hidden = false;
  ov.classList.toggle("multi", totalCards > 1);
  let stack = ov.querySelector(".clash-stack");
  if (!stack) {
    ov.innerHTML = '<div class="clash-stack"></div>';
    stack = ov.querySelector(".clash-stack");
  }
  const activeKeys = new Set(cs.map((c) => c.k));
  if (sc) activeKeys.add(sc.k);
  for (const child of [...stack.children]) {
    if (!activeKeys.has(child.dataset.ck)) {
      child.remove();
    }
  }
  for (const c of cs) {
    let card = [...stack.children].find((el) => el.dataset.ck === c.k);
    if (!card) {
      card = document.createElement("div");
      card.className = "clash-card";
      card.dataset.ck = c.k;
      card.dataset.n = String(c.i.length);
      card.innerHTML = buildClashCardBody(c, s);
      stack.append(card);
    } else if (Number(card.dataset.n) !== c.i.length) {
      card.dataset.n = String(c.i.length);
      card.innerHTML = buildClashCardBody(c, s);
    }
    const rem = s.paused ? Math.ceil(c.t / 1000) : Math.max(0, Math.ceil((c.end - serverNow()) / 1000));
    const ovt = card.querySelector(`[data-ovt="${CSS.escape(c.k)}"]`);
    if (ovt) ovt.textContent = String(rem);
    for (const id of c.i) {
      const cel = card.querySelector(`[data-ovc="${CSS.escape(`${c.k}:${id}`)}"]`);
      if (cel) cel.textContent = String(c.taps[id] ?? 0);
    }
    const ovp = card.querySelector(`[data-ovp="${CSS.escape(c.k)}"]`);
    if (ovp) ovp.textContent = `${s.p[c.at] ?? 0} passengers up for grabs`;
  }
  if (sc) {
    let card = [...stack.children].find((el) => el.dataset.ck === sc.k);
    if (!card) {
      card = document.createElement("div");
      card.className = "clash-card santa-card";
      card.dataset.ck = sc.k;
      card.innerHTML = buildSantaCardBody(sc, s);
      stack.append(card);
      setTimeout(() => {
        card.classList.add("fx-shake");
        setTimeout(() => card.classList.remove("fx-shake"), 600);
      }, 320);
    }
    const rem = s.paused ? Math.ceil(sc.t / 1000) : Math.max(0, Math.ceil((sc.end - serverNow()) / 1000));
    const ovt = card.querySelector(`[data-ovt="${CSS.escape(sc.k)}"]`);
    if (ovt) ovt.textContent = String(rem);
    const sct = card.querySelector(`[data-sct="${CSS.escape(sc.k)}"]`);
    if (sct) sct.textContent = String(sc.taps ?? 0);
    const pct = Math.min(100, Math.round(((sc.taps || 0) / Math.max(1, sc.target)) * 100));
    const scp = card.querySelector(`[data-scp="${CSS.escape(sc.k)}"]`);
    if (scp) scp.style.width = `${pct}%`;
    const scl = card.querySelector(`[data-scl="${CSS.escape(sc.k)}"]`);
    if (scl) scl.textContent = `${sc.taps ?? 0} / ${sc.target} taps`;
  }
}

function renderTeam() {
  const s = app.state;
  const el = $("#tbody");
  const mw = $("#tmapw");

  if (app.myHouse === null) {
    mw.style.display = "none";
    el.innerHTML = `<div class="tw"><h2>Choose your house</h2><div class="pick">${COL.map(
      (c, i) => `<button class="btn" style="background:${c}" data-t="pick" data-v="${i}">House ${i + 1}</button>`
    ).join("")}</div></div>`;
    return;
  }
  if (!s) {
    mw.style.display = "none";
    el.innerHTML = `<div class="tw"><h2>Connecting to Control Tower...</h2></div>`;
    return;
  }

  const H = s.h[app.myHouse];
  if (!s.started) {
    mw.style.display = "none";
    app.localClashKey = "";
    const cdSec = s.countdownEnd ? Math.max(1, Math.ceil((s.countdownEnd - serverNow()) / 1000)) : 0;
    const waitKey = `wait:${app.myHouse}:${app.conn}:${cdSec}`;
    if (app.lastTeamKey !== waitKey) {
      app.lastTeamKey = waitKey;
      el.innerHTML = `<div class="tw">
        <div class="thd" style="background:${H.col}">
          <b>${esc(H.name)}</b>
          <span class="badge ${app.conn === "open" ? "warn" : "off"}">${
            app.conn === "open" ? (cdSec ? `Starting in ${cdSec}...` : "Waiting to start") : "Reconnecting..."
          }</span>
          <button class="btn ghost" data-t="chg">Change</button>
        </div>
        <p class="tloc">${cdSec ? `Takeoff in ${cdSec}...` : "Waiting for Staff to start the game..."}</p>
      </div>`;
    }
    return;
  }

  const sc = s.sc && s.sc.house === app.myHouse ? s.sc : null;
  if (sc) {
    app.pendingFly = null;
    teamMap?.setSelectedAp(null);
    mw.style.display = "none";
    const scViewKey = sc.k;
    if (app.localClashKey !== scViewKey) {
      app.localClashKey = scViewKey;
      app.localTaps = sc.taps ?? 0;
      const pct = Math.min(100, Math.round((app.localTaps / Math.max(1, sc.target)) * 100));
      el.innerHTML = `<div class="tclash santa-tclash" style="--c:${H.col}">
        <h2>🎅 SANTA CLASH at ${esc(G[sc.at].n)}!</h2>
        <div>Tap <b>${sc.target}x</b> before time runs out or lose 50% passengers!</div>
        <div class="tm" id="t-clash-tm"></div>
        <div class="sc-prog"><i id="t-sc-bar" style="width:${pct}%"></i><span id="t-sc-lbl">${app.localTaps} / ${sc.target}</span></div>
        <button class="tapb santa-tapzone" data-t="tap">
          ${buildSantaArenaHtml(sc, H, true)}
          <span class="santa-tap-hint">TAP FAST! 👆</span>
        </button>
      </div>`;
      const tcl = el.querySelector(".santa-tclash");
      if (tcl) {
        setTimeout(() => {
          tcl.classList.add("fx-shake");
          setTimeout(() => tcl.classList.remove("fx-shake"), 600);
        }, 320);
      }
    } else {
      app.localTaps = Math.max(app.localTaps, sc.taps ?? 0);
      const b = $("#tcnt");
      if (b) b.textContent = String(app.localTaps);
      const pct = Math.min(100, Math.round((app.localTaps / Math.max(1, sc.target)) * 100));
      const bar = $("#t-sc-bar");
      if (bar) bar.style.width = `${pct}%`;
      const lbl = $("#t-sc-lbl");
      if (lbl) lbl.textContent = `${app.localTaps} / ${sc.target}`;
    }
    const tm = $("#t-clash-tm");
    if (tm) {
      tm.textContent = String(
        s.paused ? Math.ceil(sc.t / 1000) : Math.max(0, Math.ceil((sc.end - serverNow()) / 1000))
      );
    }
    app.lastTeamKey = "santa:" + scViewKey;
    return;
  }

  const cs = Array.isArray(s.cs) ? s.cs : s.c ? [s.c] : [];
  const c = cs.find((x) => x.i.includes(app.myHouse)) || null;

  // Full-screen interactive clash tapper
  if (c) {
    app.pendingFly = null;
    teamMap?.setSelectedAp(null);
    mw.style.display = "none";
    const hasHijack = Array.isArray(H.skills) && H.skills.includes("hijack");
    const clashViewKey = `${c.k}:${hasHijack ? 1 : 0}`;
    if (app.localClashKey !== clashViewKey) {
      app.localClashKey = clashViewKey;
      app.localTaps = c.taps[app.myHouse] ?? 0;
      el.innerHTML = `<div class="tclash" style="--c:${H.col}">
        <h2>Clash at ${esc(G[c.at].n)}!</h2>
        <div>Tap your plane as fast as you can</div>
        <div class="tm" id="t-clash-tm"></div>
        <button class="tapb" data-t="tap">
          <svg viewBox="-60 -42 120 84"><path d="${PLANE_PATH}" fill="${H.col}" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg>
          <b id="tcnt">${app.localTaps}</b>
        </button>
        ${
          hasHijack
            ? `<button class="skill-clash-btn" data-t="use-skill" data-v="hijack">💣 Use Skyjack Bomb (Steal All)</button>`
            : ""
        }
      </div>`;
    } else {
      app.localTaps = Math.max(app.localTaps, c.taps[app.myHouse] ?? 0);
      const b = $("#tcnt");
      if (b) b.textContent = String(app.localTaps);
    }
    const tm = $("#t-clash-tm");
    if (tm) {
      tm.textContent = String(
        s.paused ? Math.ceil(c.t / 1000) : Math.max(0, Math.ceil((c.end - serverNow()) / 1000))
      );
    }
    app.lastTeamKey = "clash:" + clashViewKey;
    return;
  }

  mw.style.display = "block";
  app.localClashKey = "";
  if (app.pendingFly && (H.fly || !nb(H.at).includes(app.pendingFly))) {
    app.pendingFly = null;
  }
  teamMap.setSelectedAp(app.pendingFly);
  teamMap.syncStaticState(s, app.myHouse);
  teamMap.syncPlanes(s, app.myHouse, s.paused ? s.t0 + (s.dur - s.tl) * 1000 : serverNow());

  if (!app.teamSc && mw.clientWidth) {
    app.teamSc = true;
    const p = G[H.at];
    const svgW = $("#tmapsvg").clientWidth || 1000;
    mw.scrollLeft = ((52 + p.x * 0.9) * svgW) / 1400 - mw.clientWidth / 2;
    mw.scrollTop = ((34.5 + p.y * 0.9) * svgW) / 1400 - mw.clientHeight / 2;
  }

  const dests = getDests(s);
  const coParked = !H.fly && !dests.includes(H.at) && s.h.some((x) => x.id !== H.id && !x.fly && x.at === H.at);

  // Only rebuild #tbody HTML when structural state changes (not just 1s timer ticks), keeping taps responsive.
  const au = s.au || null;
  if ((au?.id || null) !== app.lastBidAuctionId) {
    app.lastBidAuctionId = au?.id || null;
    app.bidDraft = "";
  }
  const auRanked = au ? getAuctionRanking(s, au) : [];
  const topEntry = auRanked[0] && auRanked[0].amount > 0 ? auRanked[0] : null;
  const myBid = Number(au?.bids?.[H.id]?.amount) || 0;

  if (document.activeElement?.id === "t-bid-input" && au && !au.result) {
    const tl = $("#t-tl");
    if (tl) tl.textContent = fmtTime(getTimerLeft(s));
    const atl = $("#t-au-tl");
    if (atl) atl.textContent = fmtTime(getAuctionLeft(s));
    const topEl = $("#t-au-top");
    if (topEl) topEl.textContent = topEntry ? `$${topEntry.amount} (${topEntry.h.name})` : "$0";
    const mineEl = $("#t-au-mine");
    if (mineEl) mineEl.textContent = `$${myBid}`;
    return;
  }

  const structKey = JSON.stringify({
    h: app.myHouse,
    sid: s.sid,
    started: s.started,
    ds: dests,
    paused: s.paused,
    lastRound: Boolean(s.lastRound),
    ended: Boolean(s.ended),
    conn: app.conn,
    err: app.teamErr,
    H,
    coParked,
    wait: s.p[H.at],
    ranks: s.h.map((x) => [x.id, x.money]),
    auId: au?.id || null,
    auRes: au?.result || null,
    auTop: topEntry ? [topEntry.h.id, topEntry.amount] : null,
    auMine: myBid,
    lg: s.lg,
  });

  if (structKey !== app.lastTeamKey) {
    app.lastTeamKey = structKey;
    const flActive = Boolean(H.fly);
    const rank = [...s.h].sort((a, b) => b.money - a.money);

    const badgeClass = s.ended ? "off" : s.paused ? "warn" : app.conn === "open" ? "live" : "off";
    const badgeText = s.ended ? "ENDED" : s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting...";

    const mySkills = Array.isArray(H.skills) ? H.skills : [];
    let auctionHtml = "";
    if (au && SKILLS[au.skill]) {
      const aDef = SKILLS[au.skill];
      if (au.result) {
        const winH = au.result.winner !== null ? s.h[au.result.winner] : null;
        auctionHtml = `<div class="tau-card tau-done">
          <div class="tau-head"><b>🔨 ${aDef.icon} ${esc(aDef.name)}</b><span class="badge warn">CLOSED</span></div>
          <div class="tau-res">${
            winH
              ? `🏆 <b>${esc(winH.name)}</b>${winH.id === H.id ? " (YOU!)" : ""} won for <b>$${au.result.amount}</b>`
              : "Ended with no bids"
          }</div>
        </div>`;
      } else {
        const alreadyOwned = mySkills.includes(au.skill);
        const draftVal = app.bidDraft !== "" ? app.bidDraft : String(Math.min(H.money, Math.max(myBid + 100, (topEntry?.amount || 0) + 100)));
        auctionHtml = `<div class="tau-card">
          <div class="tau-head">
            <b>🔨 ${aDef.icon} ${esc(aDef.name)}</b>
            <span class="tau-tm" id="t-au-tl">${fmtTime(getAuctionLeft(s))}</span>
          </div>
          <div class="tau-stats">
            <span>Top: <b id="t-au-top">${topEntry ? `$${topEntry.amount} (${esc(topEntry.h.name)})` : "$0"}</b></span>
            <span>Yours: <b id="t-au-mine">$${myBid}</b></span>
          </div>
          ${
            alreadyOwned
              ? `<div class="tau-owned">You already own this skill</div>`
              : `<div class="tau-presets">
                  <button class="btn ghost" data-t="bid-preset" data-v="100">+$100</button>
                  <button class="btn ghost" data-t="bid-preset" data-v="300">+$300</button>
                  <button class="btn ghost" data-t="bid-preset" data-v="500">+$500</button>
                  <button class="btn ghost" data-t="bid-preset" data-v="1000">+$1000</button>
                  <button class="btn ghost" data-t="bid-preset" data-v="beat">Beat #1</button>
                </div>
                <div class="tau-form">
                  <input id="t-bid-input" type="number" min="1" max="${H.money}" value="${esc(draftVal)}" placeholder="Bid amount">
                  <button class="btn amb" data-t="bid-submit" ${s.paused || H.money <= myBid ? "disabled" : ""}>Bid</button>
                </div>`
          }
        </div>`;
      }
    }
    const skillsHtml =
      mySkills.length > 0
        ? `<div class="tskill-card">
            <h3>✨ Skill Available</h3>
            ${mySkills
              .map((skId) => {
                const def = SKILLS[skId];
                if (!def) return "";
                let disabled = s.paused;
                let note = def.desc;
                let extraCtrl = "";
                if (skId === "warp" && (H.fly || dests.includes(H.at))) {
                  disabled = true;
                  note = dests.includes(H.at) ? "Already at a Target Landmark" : "Wait for landing first";
                } else if (skId === "hijack" && !coParked) {
                  disabled = true;
                  note = "Requires sharing a non-target airport with another plane (or during Clash)";
                } else if (skId === "trap") {
                  const trapTarget = app.trapAp && G[app.trapAp] ? app.trapAp : dests[0] || AP[0].c;
                  note = "Place a secret trap at any airport. Next rival to land loses 50% passengers!";
                  extraCtrl = `<select id="trap-ap" class="trap-select">${AP.map(
                    (a) =>
                      `<option value="${a.c}" ${a.c === trapTarget ? "selected" : ""}>${esc(a.n)} (${a.c})${
                        dests.includes(a.c) ? " ★" : ""
                      }</option>`
                  ).join("")}</select>`;
                }
                return `<div class="tskill-item">
                  <div class="sk-info">
                    <div class="sk-name">${def.icon} ${esc(def.name)}</div>
                    <div class="sk-desc">${esc(note)}</div>
                    ${extraCtrl}
                  </div>
                  <button class="btn amb" data-t="use-skill" data-v="${skId}" ${disabled ? "disabled" : ""}>Use</button>
                </div>`;
              })
              .join("")}
          </div>`
        : "";

    el.innerHTML = `<div class="tw">
      <div class="thd" style="background:${H.col}">
        <b>${esc(H.name)}${H.jet ? " · 🛩️ ATTACK JET" : ""}</b>
        <span class="badge ${badgeClass}">${badgeText}</span>
        <button class="btn ghost" data-t="chg">Change</button>
      </div>
      ${auctionHtml}
      <div class="tdest">
        <span>Fly to</span> <b>${dests.map((c) => `${esc(G[c]?.n || c)} (${c})`).join(" / ")}</b>
        ${s.ended ? `<span class="badge off">ENDED</span>` : s.lastRound ? `<span class="badge warn">FINAL ROUND</span>` : ""}
        <span class="tm-r" id="t-tl">${fmtTime(getTimerLeft(s))}</span>
      </div>
      <div class="tgrid">
        <div><small>Money</small><b>&#3647;${H.money}</b></div>
        <div><small>Passenger</small><b>${H.pax} <span class="cap">/ ${H.jet ? "∞" : (H.maxPax ?? MAX_PAX)}</span></b>${
          H.biz > 0 ? `<small>${H.biz} business ($${BIZ})</small>` : ""
        }</div>
        <div><small>Fuel</small><b>${H.fuel} <span class="cap">/${MAXF}</span></b></div>
        <div><small>Ticket</small><b>${H.tk} <span class="cap">/${MAX_TK}</span></b></div>
      </div>
      <div class="tpanel">
        <div class="tloc">${
          flActive
            ? `Flying to ${esc(G[H.fly.to].n)}`
            : `At ${esc(G[H.at].n)} (${s.p[H.at] ?? 0} waiting)`
        }</div>
      </div>
      <div class="tpanel">
        <h3>Fly to (tap route or map)</h3>
        <div class="troutes">${
          flActive
            ? `<div class="tloc">In the air to ${esc(G[H.fly.to].n)}...</div>`
            : nb(H.at)
                .map((code) => {
                  const c = cost(H.at, code);
                  const disabled = s.paused || H.tk < 1 || H.fuel < c;
                  const isDest = dests.includes(code);
                  return `<button class="btn ${isDest ? "dest-btn" : ""}" data-t="fly" data-v="${code}" ${
                    disabled ? "disabled" : ""
                  }>${isDest ? "★ " : ""}${esc(G[code].n)} (${code}) <span>fuel ${c}</span></button>`;
                })
                .join("")
        }</div>
      </div>
      ${skillsHtml}
      ${app.teamErr ? `<p class="terr">${esc(app.teamErr)}</p>` : ""}
      <div class="tpanel">
        <h3>Leaderboard</h3>
        ${rank
          .map(
            (x, k) =>
              `<div class="row"><span class="hbadge" style="background:${x.col}">${x.id + 1}</span><span class="n">${
                k + 1
              }. ${esc(x.name)}${x.id === app.myHouse ? " (you)" : ""}</span><span class="m">$${x.money}</span></div>`
          )
          .join("")}
      </div>
      <div class="tpanel">
        <h3>Live Feed</h3>
        <div class="log">${s.lg.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
      </div>
    </div>`;
  } else {
    const tl = $("#t-tl");
    if (tl) tl.textContent = fmtTime(getTimerLeft(s));
  }
}

function renderStaff() {
  const s = app.state;
  const el = $("#staffp");
  if (!ROLES[app.staffRole]) {
    el.innerHTML = `<div class="tw">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;flex-wrap:wrap">
        <h2 style="margin:0">Which table are you?</h2>
        <div class="rew">
          <a href="#leaderboard" target="_blank" class="btn ghost" title="Open OBS Leaderboard (1920x1080)">🏆 Leaderboard</a>
          <a href="#control" class="btn ghost gear-btn" title="Open Control Tower">${GEAR_SVG}<span>Control</span></a>
        </div>
      </div>
      <div class="pick">${Object.entries(ROLES)
        .map(([k, r]) => `<button class="btn amb" data-s="role" data-v="${k}">${esc(r.n)}</button>`)
        .join("")}</div>
      <div class="staff-ctrl" style="margin-top:16px">
        <h3>Player Links (แยกตามบ้าน)</h3>
        <div class="rew">
          <button class="btn ghost" data-s="copy-play">Copy #play (All)</button>
          ${COL.map(
            (c, i) =>
              `<button class="btn ghost" data-s="copy-house" data-v="${i + 1}"><span class="hbadge" style="background:${c}">${
                i + 1
              }</span>Copy H${i + 1}</button>`
          ).join("")}
        </div>
        <h3>Staff Table Links (แยกตามโต๊ะ)</h3>
        <div class="rew">
          <button class="btn ghost" data-s="copy-staff">Copy #staff (All)</button>
          ${Object.entries(ROLES)
            .map(([k, r]) => `<button class="btn ghost" data-s="copy-table" data-v="${k}">Copy ${esc(r.n)}</button>`)
            .join("")}
        </div>
        <h3>OBS / Broadcast Links</h3>
        <div class="rew">
          <button class="btn ghost" data-s="copy-leaderboard">📋 Copy #leaderboard (OBS 1920×1080)</button>
          <a href="#leaderboard" target="_blank" class="btn ghost">↗ Open #leaderboard</a>
          <button class="btn ghost" data-s="copy-control">📋 Copy #control</button>
        </div>
      </div>
    </div>`;
    return;
  }
  if (!s) {
    el.innerHTML = `<div class="tw"><h2>Connecting to Control Tower...</h2></div>`;
    return;
  }
  const R0 = ROLES[app.staffRole];
  const isTicketControl = app.staffRole === "tk";
  const isFuelGame = app.staffRole === "fuel";
  const isCapGame = app.staffRole === "cap";
  const sessMeta = getSessionMeta(s.sid);
  const key = JSON.stringify({
    r: app.staffRole,
    sid: s.sid,
    m: app.staffMsg,
    c: app.conn,
    started: s.started,
    cd: Boolean(s.countdownEnd),
    fg: isFuelGame ? app.fuelGame : null,
    cg: isCapGame ? { house: app.capGame.house, phase: app.capGame.phase, last: app.capGame.last } : null,
    h: s.h,
    d: isTicketControl ? getDests(s).join(",") : "",
    paused: s.paused,
    lastRound: Boolean(s.lastRound),
    ended: Boolean(s.ended),
  });
  if (key === app.lastStaffKey) return;
  app.lastStaffKey = key;

  const badgeClass = s.ended ? "off" : !s.started || s.paused ? "warn" : app.conn === "open" ? "live" : "off";
  const badgeText = s.ended ? "ENDED" : !s.started ? "Waiting" : s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting";

  let fuelGameHtml = "";
  if (isFuelGame) {
    const fg = app.fuelGame;
    const fHouse = s.h[fg.house];
    const lastHtml = fg.last
      ? `<div class="fuel-res">${esc(s.h[fg.last.house]?.name)} stopped at <b>${fg.last.sec.toFixed(
          2
        )}s</b> → <b>+${fg.last.fuel} fuel</b></div>`
      : "";
    fuelGameHtml = `<div class="fuel-game">
      <h3>5-Second Blind Timer (&le; 5.00s = up to +30 fuel, &gt; 5.00s = 0)</h3>
      <div class="tabs">${s.h
        .map(
          (x) =>
            `<button class="tab ${x.id === fg.house ? "on" : ""}" style="color:${x.col}" data-s="fhouse" data-v="${
              x.id
            }" ${fg.phase !== "idle" ? "disabled" : ""}>${esc(x.name)}</button>`
        )
        .join("")}</div>
      ${lastHtml}<button class="btn amb fuel-stop" data-s="fstart">Play Blind Timer (${esc(fHouse.name)})</button>
    </div>`;
  }

  let capGameHtml = "";
  if (isCapGame) {
    const cg = app.capGame;
    const cHouse = s.h[cg.house];
    const lastHtml = cg.last
      ? `<div class="fuel-res">${esc(s.h[cg.last.house]?.name)} got <b>${cg.last.correct}/6</b> → <b>+${cg.last.gain} max pax</b></div>`
      : "";
    capGameHtml = `<div class="fuel-game">
      <h3>6-Color Memory Flash (500ms each &rarr; +1 max pax)</h3>
      <div class="tabs">${s.h
        .map(
          (x) =>
            `<button class="tab ${x.id === cg.house ? "on" : ""}" style="color:${x.col}" data-s="chouse" data-v="${
              x.id
            }" ${cg.phase !== "idle" ? "disabled" : ""}>${esc(x.name)}</button>`
        )
        .join("")}</div>
      ${lastHtml}<button class="btn amb fuel-stop" data-s="cstart">Play Color Memory (${esc(cHouse.name)})</button>
    </div>`;
  }

  el.innerHTML = `<div class="tw">
    <div class="thd" style="background:#ffb81c;color:#0b1b33;text-shadow:none">
      <b>${esc(R0.n)}</b>
      <span class="badge ${sessMeta.isDemo ? "warn" : "live"}">${esc(sessMeta.label)}</span>
      <span class="badge ${badgeClass}">${badgeText}</span>
      <div class="rew">
        <button class="btn ghost" data-s="chg">Change table</button>
      </div>
    </div>
    <p class="tloc">${
      isTicketControl
        ? `Destinations: <b style="color:var(--amber)">${getDests(s).map((c) => `${esc(G[c]?.n || c)} (${c})`).join(" / ")}</b> · <b id="s-tl">${fmtTime(
            getTimerLeft(s)
          )}</b>`
        : `Tap an amount to give that house ${esc(R0.lab)}.`
    }${app.staffMsg ? ` <span style="color:var(--ok)">${esc(app.staffMsg)}</span>` : ""}</p>
    ${fuelGameHtml}
    ${capGameHtml}
    <div class="sgrid">${s.h
      .map((x) => {
        const hMax = x.jet ? "∞" : (x.maxPax ?? MAX_PAX);
        return `<div class="scard">
          <div class="sh" style="background:${x.col}"><span style="display:flex;align-items:center"><span class="hbadge" style="background:rgba(0,0,0,.28)">${
            x.id + 1
          }</span>${esc(x.name)}${x.jet ? " 🛩️" : ""}</span><span style="font-size:13px">${
            x.fly ? `✈ ${x.fly.to}` : `At ${x.at}`
          } · Pax ${x.pax}/${hMax}</span></div>
          <div class="ss"><span>$${x.money}</span><span>Fuel ${x.fuel}/${MAXF}</span><span>Tickets ${x.tk}/${MAX_TK}</span><span>${
            x.biz > 0 ? `Biz ${x.biz} · ` : ""
          }Max ${hMax}</span></div>
          <div class="sb2">${R0.amts
            .map((n) => {
              const disGive = (isTicketControl && x.tk >= MAX_TK) || (isFuelGame && x.fuel >= MAXF);
              return `<button class="btn amb" data-s="give" data-v="${x.id}" data-n="${n}" ${disGive ? "disabled" : ""}>+${n}</button>`;
            })
            .join("")}</div>
        </div>`;
      })
      .join("")}</div>
  </div>`;
  renderFuelOverlay();
  renderCapOverlay();
}

function renderFuelOverlay() {
  const ov = $("#fuel-ov");
  if (!ov) return;
  const fg = app.fuelGame;
  if (role !== "staff" || app.staffRole !== "fuel" || fg.phase === "idle") {
    ov.hidden = true;
    ov.dataset.phase = "";
    ov.innerHTML = "";
    return;
  }
  const key = fg.phase === "result" && fg.last ? `result:${fg.last.sec}:${fg.last.fuel}:${fg.last.house}` : fg.phase;
  ov.hidden = false;
  if (ov.dataset.phase === key) return;
  ov.dataset.phase = key;
  if (fg.phase === "ready" || fg.phase === "running") {
    ov.innerHTML = `<button class="fuel-ov-close" data-s="fclose" aria-label="Close">×</button>
      <button class="fuel-red-btn ${fg.phase === "running" ? "running" : ""}" data-s="fbtn" aria-label="Blind timer button"></button>`;
  } else if (fg.phase === "result" && fg.last) {
    const hName = app.state?.h[fg.last.house]?.name || `House ${fg.last.house + 1}`;
    ov.innerHTML = `<button class="fuel-ov-close" data-s="fclose" aria-label="Close">×</button>
      <div class="fuel-red-btn done">
        <div class="fuel-res-time">${fg.last.sec.toFixed(2)}s</div>
      </div>
      <div class="fuel-res-gain">+${fg.last.fuel} Fuel</div>
      <div class="fuel-res-house">${esc(hName)}</div>
      <button class="btn amb" style="padding:12px 32px;font-size:18px" data-s="fclose">Done</button>`;
  }
}

function stopCapTimer() {
  if (app.capGame.timer) {
    clearTimeout(app.capGame.timer);
    app.capGame.timer = null;
  }
}

function startCapGame() {
  stopCapTimer();
  const seq = CAP_COLORS.map((c) => c.id);
  for (let i = seq.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [seq[i], seq[j]] = [seq[j], seq[i]];
  }
  const cg = app.capGame;
  cg.phase = "flashing";
  cg.seq = seq;
  cg.flashIdx = -1;
  cg.picked = [];
  cg.last = null;
  renderCapOverlay();
  renderStaff();

  const step = (idx) => {
    if (cg.phase !== "flashing") return;
    if (idx >= seq.length) {
      cg.phase = "select";
      cg.flashIdx = -1;
      cg.timer = null;
      renderCapOverlay();
      return;
    }
    cg.flashIdx = idx;
    renderCapOverlay();
    cg.timer = setTimeout(() => step(idx + 1), CAP_FLASH_MS);
  };

  cg.timer = setTimeout(() => step(0), 350);
}

function renderCapOverlay() {
  const ov = $("#cap-ov");
  if (!ov) return;
  const cg = app.capGame;
  if (role !== "staff" || app.staffRole !== "cap" || cg.phase === "idle") {
    ov.hidden = true;
    ov.dataset.phase = "";
    ov.innerHTML = "";
    return;
  }
  const key =
    cg.phase === "flashing"
      ? `flashing:${cg.flashIdx}`
      : cg.phase === "select"
        ? `select:${cg.picked.join(",")}`
        : cg.last
          ? `result:${cg.last.house}:${cg.last.correct}:${cg.last.gain}`
          : cg.phase;
  ov.hidden = false;
  if (ov.dataset.phase === key) return;
  ov.dataset.phase = key;

  if (cg.phase === "flashing") {
    const col = cg.flashIdx >= 0 ? CAP_COLORS[cg.seq[cg.flashIdx]]?.hex || "#ffffff" : "#ffffff";
    ov.innerHTML = `<button class="fuel-ov-close" data-s="cclose" aria-label="Close">×</button>
      <div class="cap-circle" style="background:${col}"></div>`;
  } else if (cg.phase === "select") {
    const dots = cg.seq
      .map((_, i) => {
        const pickedId = cg.picked[i];
        const bg = pickedId !== undefined ? CAP_COLORS[pickedId]?.hex : "rgba(255,255,255,.22)";
        return `<span class="cap-dot" style="background:${bg}"></span>`;
      })
      .join("");
    const opts = CAP_COLORS.map((c) => {
      const used = cg.picked.includes(c.id);
      return `<button class="cap-opt" data-s="copt" data-v="${c.id}" style="background:${c.hex}" ${
        used ? "disabled" : ""
      } aria-label="${c.name}"></button>`;
    }).join("");
    ov.innerHTML = `<button class="fuel-ov-close" data-s="cclose" aria-label="Close">×</button>
      <div class="cap-circle" style="background:#ffffff"></div>
      <div class="cap-dots">${dots}</div>
      <div class="cap-opts">${opts}</div>`;
  } else if (cg.phase === "result" && cg.last) {
    const hName = app.state?.h[cg.last.house]?.name || `House ${cg.last.house + 1}`;
    ov.innerHTML = `<button class="fuel-ov-close" data-s="cclose" aria-label="Close">×</button>
      <div class="cap-circle done">
        <div class="fuel-res-time">${cg.last.correct}/6</div>
      </div>
      <div class="fuel-res-gain">+${cg.last.gain} Max Pax</div>
      <div class="fuel-res-house">${esc(hName)}</div>
      <button class="btn amb" style="padding:12px 32px;font-size:18px" data-s="cclose">Done</button>`;
  }
}

function showFxBanner(fx, s) {
  let el = $("#fx-banner");
  if (!el) {
    el = document.createElement("div");
    el.id = "fx-banner";
    el.className = "fx-banner";
    document.body.append(el);
  }
  const hName = esc(s.h[fx.house]?.name || `House ${fx.house + 1}`);
  let title = "";
  let sub = "";
  let cls = `fx-banner fx-${fx.type}`;
  if (fx.type === "warp") {
    title = `⚡🚀 ${hName} BLASTED WITH SKYWARP EXPRESS!`;
    sub = `Rocketed ${fx.from} → ${G[fx.to]?.n || fx.to} (${fx.to})`;
  } else if (fx.type === "hijack") {
    const isVictim = role === "team" && Array.isArray(fx.victims) && fx.victims.includes(app.myHouse);
    if (isVictim) {
      title = `💣 YOU GOT SKYJACKED!`;
      sub = `${hName} detonated Skyjack Bomb at ${G[fx.at]?.n || fx.at} and stole ALL passengers (${fx.take} pax)!`;
      cls += " fx-victim";
    } else {
      title = `💣 ${hName} detonated Skyjack Bomb!`;
      sub = `Stole ALL passengers at ${G[fx.at]?.n || fx.at} (${fx.take} pax)`;
    }
  } else if (fx.type === "jet-steal") {
    const isVictim = role === "team" && Array.isArray(fx.victims) && fx.victims.includes(app.myHouse);
    if (isVictim) {
      title = `🛩️ RAIDED BY ATTACK JET!`;
      sub = `${hName}'s Attack Jet stole ALL your passengers at ${G[fx.at]?.n || fx.at} (${fx.take} pax)!`;
      cls += " fx-victim";
    } else {
      title = `🛩️ ${hName}'s Attack Jet raided ${G[fx.at]?.n || fx.at}!`;
      sub = `Stole ${fx.take} passengers on collision!`;
    }
  } else if (fx.type === "santa-win") {
    title = `🎅🛡️ ${hName} DEFENDED SANTA'S CLASH!`;
    sub = `Reached ${fx.taps}/${fx.target} taps at ${G[fx.at]?.n || fx.at} — all passengers safe!`;
  } else if (fx.type === "santa-lose") {
    title = `🎅💨 SANTA RAIDED ${hName}!`;
    sub =
      role === "team" && app.myHouse === fx.house
        ? `Only ${fx.taps}/${fx.target} taps at ${G[fx.at]?.n || fx.at} — lost ${fx.lost} passengers!`
        : `${hName} tapped ${fx.taps}/${fx.target} at ${G[fx.at]?.n || fx.at} and lost ${fx.lost} passengers!`;
    if (role === "team" && app.myHouse === fx.house) cls += " fx-victim";
  } else if (fx.type === "auction") {
    const aDef = SKILLS[fx.skill];
    title = `🔨 ${hName} won ${aDef?.icon || ""} ${esc(aDef?.name || fx.skill)}!`;
    sub = `Winning bid: $${fx.amount}`;
  } else if (fx.type === "trap") {
    const byName = esc(s.h[fx.by]?.name || `House ${(fx.by ?? 0) + 1}`);
    title = `🕸️ PHANTOM SNARE TRIGGERED!`;
    if (role === "team" && app.myHouse === fx.house) {
      sub = `You hit ${byName}'s hidden trap at ${G[fx.at]?.n || fx.at} — Lost ${fx.lost} passengers!`;
      cls += " fx-victim";
    } else if (role === "team" && app.myHouse === fx.by) {
      sub = `Your trap caught ${hName} at ${G[fx.at]?.n || fx.at}! (-${fx.lost} pax)`;
      cls += " fx-trapper";
    } else {
      sub = `${hName} hit ${byName}'s trap at ${G[fx.at]?.n || fx.at} — Lost ${fx.lost} passengers!`;
    }
  }
  el.className = cls;
  el.innerHTML = `<div class="fx-title">${title}</div><div class="fx-sub">${esc(sub)}</div>`;
  el.hidden = false;

  if (fx.type === "warp") {
    const target = role === "host" ? $("main") : role === "team" ? $("#team") : null;
    if (target) {
      target.classList.remove("fx-shake-big");
      void target.offsetWidth;
      target.classList.add("fx-shake-big");
      setTimeout(() => target.classList.remove("fx-shake-big"), 1150);
    }
  } else if (fx.type === "trap" || fx.type === "hijack" || fx.type === "jet-steal" || fx.type === "santa-lose") {
    const target = role === "host" ? $("main") : role === "team" ? $("#team") : null;
    if (target) {
      target.classList.remove("fx-shake");
      void target.offsetWidth;
      target.classList.add("fx-shake");
      setTimeout(() => target.classList.remove("fx-shake"), 650);
    }
  }

  clearTimeout(app.fxBannerTimer);
  app.fxBannerTimer = setTimeout(() => {
    el.hidden = true;
  }, fx.type === "trap" || fx.type === "warp" ? 4500 : 3400);
}

function processSkillFx(s) {
  if (!s || !Array.isArray(s.fx)) return;
  for (const fx of s.fx) {
    if (!fx?.id || app.seenFx.has(fx.id)) continue;
    app.seenFx.add(fx.id);
    if (fx.type === "test-audio") {
      if (role === "host") playTestSfx();
      continue;
    }
    if (role === "host") {
      if (fx.type === "warp") playWarpSfx();
      else if (fx.type === "hijack" || fx.type === "jet-steal") playHijackSfx();
      else if (fx.type === "trap") playTrapHitSfx();
      else if (fx.type === "santa-win") playSantaWinSfx();
      else if (fx.type === "santa-lose") playSantaLoseSfx();
      else if (fx.type === "auction") playAuctionStartSfx();
    }
    hostMap?.triggerMapFx(fx);
    teamMap?.triggerMapFx(fx);
    showFxBanner(fx, s);
  }
}

function renderControl() {
  const s = app.state;
  const el = $("#controlp");
  if (!el) return;
  if (!s) {
    el.innerHTML = `<div class="tw"><h2>Connecting to Control Tower...</h2></div>`;
    return;
  }
  if (
    [
      "s-dur",
      "spawn-rate",
      "spawn-wait",
      "ev-text",
      "ev-skill",
      "sk-au-skill",
      "sk-au-dur",
      "sk-sc-target",
      "sk-sc-dur",
      "ctrl-vol",
    ].includes(document.activeElement?.id) ||
    document.activeElement?.id?.startsWith("biz-") ||
    document.activeElement?.id?.startsWith("cap-")
  ) {
    if (s.au && !s.au.result) {
      const atl = $("#sk-au-tl");
      if (atl) atl.textContent = fmtTime(getAuctionLeft(s));
      syncAuctionChart($("#sk-au-chart"), s, s.au);
    }
    return;
  }
  const sessMeta = getSessionMeta(s.sid);
  const selHouse = s.h[app.sel] || s.h[0];
  const skHouse = s.h[app.skillHouse] || s.h[0];
  const curSk = Array.isArray(skHouse.skills) ? skHouse.skills : [];
  const au = s.au || null;
  const auLive = Boolean(au && !au.result);

  const key = JSON.stringify({
    sid: s.sid,
    c: app.conn,
    m: app.controlMsg,
    started: s.started,
    cd: Boolean(s.countdownEnd),
    paused: s.paused,
    lastRound: Boolean(s.lastRound),
    ended: Boolean(s.ended),
    sel: app.sel,
    d: getDests(s).join(","),
    dur: s.dur,
    rateScale: s.rateScale,
    maxWait: s.maxWait,
    wait: s.p[selHouse.at],
    skH: app.skillHouse,
    auSk: app.auctionSkill,
    auDur: app.auctionDur,
    ev: s.ev,
    auId: au?.id || null,
    auRes: au?.result || null,
    scId: s.sc?.id || null,
    scTaps: s.sc?.taps || 0,
    scCfg: s.scCfg,
    audio: s.audio || { muted: false, volume: 0.8 },
    lbReveal: s.lbReveal || { mode: "idle", count: 0, ts: 0 },
    h: s.h,
  });

  if (key !== app.lastControlKey) {
    app.lastControlKey = key;
    const badgeClass = s.ended ? "off" : !s.started || s.paused ? "warn" : app.conn === "open" ? "live" : "off";
    const badgeText = s.ended ? "ENDED" : !s.started ? "Waiting" : s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting";

    let startBanner = "";
    if (!s.started) {
      startBanner = `<div class="staff-head-meta" style="margin-top:10px">
        <span>${s.countdownEnd ? "Starting countdown..." : "Game is waiting on blank map"}</span>
        <button class="btn amb" data-s="start" ${s.countdownEnd ? "disabled" : ""}>${
          s.countdownEnd ? "Starting..." : "Start game"
        }</button>
      </div>`;
    }

    let auStatusHtml = "";
    if (au && SKILLS[au.skill]) {
      const aDef = SKILLS[au.skill];
      if (au.result) {
        const winH = au.result.winner !== null ? s.h[au.result.winner] : null;
        auStatusHtml = `<div class="au-win" style="margin-top:10px">
          <div class="au-win-tag">🔨 AUCTION CLOSED</div>
          <div class="au-win-skill">${aDef.icon} ${esc(aDef.name)}</div>
          <div class="au-win-name">${
            winH ? `🏆 ${esc(winH.name)} won for <b>$${au.result.amount}</b>` : "No bids placed"
          }</div>
        </div>`;
      } else {
        auStatusHtml = `<div class="au-live-box">
          <div class="au-head">
            <div><small>🔨 LIVE AUCTION</small><b>${aDef.icon} ${esc(aDef.name)}</b></div>
            <span class="au-tm" id="sk-au-tl">${fmtTime(getAuctionLeft(s))}</span>
          </div>
          <div class="au-chart" id="sk-au-chart"></div>
        </div>`;
      }
    }

    el.innerHTML = `<div class="tw">
      <div class="thd" style="background:#ffb81c;color:#0b1b33;text-shadow:none">
        <b>🎛️ Tower Control &amp; Skills Console</b>
        <span class="badge ${sessMeta.isDemo ? "warn" : "live"}">${esc(sessMeta.label)}</span>
        <span class="badge ${badgeClass}">${badgeText}</span>
      </div>
      ${app.controlMsg ? `<p class="tloc" style="margin:8px 0;color:var(--ok)">${esc(app.controlMsg)}</p>` : ""}
      ${startBanner}

      <div class="staff-ctrl" style="margin-top:12px">
        <h3>Active Session (Cloudflare D1)</h3>
        <div class="sess-tabs">${SESSIONS.map(
          (sess) =>
            `<button class="sess-tab ${sess.isDemo ? "demo" : ""} ${sess.id === s.sid ? "on" : ""}" data-s="switch-sess" data-v="${
              sess.id
            }">${esc(sess.label)}</button>`
        ).join("")}</div>
        <p class="mute" style="margin:0 0 10px;font-size:12px">${
          sessMeta.isDemo
            ? "Demo mode: Reset freely anytime without password. Skills enabled for testing."
            : `${sessMeta.label} (Day ${sessMeta.day}): Switching carries Money & Fuel forward and resets Passengers. Reset requires password.`
        }</p>

        <h3>Tower Control</h3>
        <div class="staff-head-meta">
          <span>Fly to <b>${getDests(s).map((c) => `${esc(G[c]?.n || c)} (${c})`).join(" / ")}</b></span>
          <b id="s-tl">${fmtTime(getTimerLeft(s))}</b>
        </div>
        <div class="tools">
          Destination every <input id="s-dur" type="number" value="${s.dur}" min="30" max="3600"> sec
          <button class="btn ghost" data-s="newm">Change now</button>
        </div>
        <div class="rew" style="margin-top:10px">
          ${
            s.started
              ? `<button class="btn" data-s="pause">${s.paused ? "Resume" : "Pause"}</button>`
              : `<button class="btn amb" data-s="start" ${s.countdownEnd ? "disabled" : ""}>${
                s.countdownEnd ? "Starting..." : "Start game"
              }</button>`
          }
          <button class="btn ${s.lastRound ? "danger" : "ghost"}" data-s="last-round">${
            s.lastRound ? "🏁 Last Round: ON (Cancel)" : "🏁 Mark Last Round"
          }</button>
          <button class="btn ghost" data-s="save-cp">Save Checkpoint</button>
          <button class="btn danger" data-s="reset">${sessMeta.isDemo ? "Reset Demo" : "Reset (2-Step)"}</button>
        </div>

        <div class="tools" style="margin-top:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <button class="btn ${s.audio?.muted ? "danger" : "on"}" data-s="toggle-mute">${
            s.audio?.muted ? "🔇 Host Sound: MUTED" : "🔊 Host Sound: ON"
          }</button>
          <button class="btn ghost" data-s="test-audio">🔔 Test Sound</button>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700">
            <span>Volume</span>
            <input id="ctrl-vol" type="range" min="0" max="100" value="${Math.round(
              (s.audio?.volume ?? 0.8) * 100
            )}" style="width:130px;accent-color:#ffb81c">
            <span id="ctrl-vol-lbl">${Math.round((s.audio?.volume ?? 0.8) * 100)}%</span>
          </label>
        </div>

        <h3>Spawn Settings (Airports)</h3>
        <div class="spawn-row">
          <span>Rate:</span>
          ${[0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
            .map(
              (r) =>
                `<button class="btn ${(s.rateScale ?? 1) === r ? "on" : "ghost"}" data-s="set-rate" data-v="${r}">${r}x</button>`
            )
            .join("")}
          <input id="spawn-rate" type="number" step="0.1" min="0.1" max="20" value="${s.rateScale ?? 1}">
        </div>
        <div class="spawn-row">
          <span>Fine-tune:</span>
          ${[-0.5, -0.25, -0.1, 0.1, 0.25, 0.5]
            .map(
              (d) =>
                `<button class="btn ${d > 0 ? "amb" : "ghost"}" data-s="rate-step" data-v="${d}">${
                  d > 0 ? `+${d}` : d
                }x</button>`
            )
            .join("")}
        </div>
        <div class="spawn-row">
          <span>Max waiting:</span>
          ${[20, 40, 60, 100, 0]
            .map(
              (m) =>
                `<button class="btn ${(s.maxWait ?? 0) === m ? "on" : "ghost"}" data-s="set-wait" data-v="${m}">${
                  m === 0 ? "∞" : m
                }</button>`
            )
            .join("")}
          <input id="spawn-wait" type="number" min="0" max="1000" value="${s.maxWait ?? 0}" placeholder="0=∞">
        </div>

        <h3>Business Class (This Round · $${BIZ}/pax)</h3>
        <div class="biz-grid">${s.h
          .map(
            (x) => `<div class="biz-item">
              <span style="display:flex;align-items:center;font-weight:700"><span class="hbadge" style="background:${x.col}">${
                x.id + 1
              }</span>H${x.id + 1}</span>
              <div class="biz-ctrl">
                <button class="btn ghost" data-s="biz-step" data-h="${x.id}" data-v="-2">-2</button>
                <input id="biz-${x.id}" type="number" min="0" max="200" value="${x.biz || 0}" data-h="${x.id}">
                <button class="btn amb" data-s="biz-step" data-h="${x.id}" data-v="2">+2</button>
              </div>
            </div>`
          )
          .join("")}</div>

        <h3>Initial / Max Pax per House</h3>
        <div class="biz-grid">${s.h
          .map(
            (x) => `<div class="biz-item">
              <span style="display:flex;align-items:center;font-weight:700"><span class="hbadge" style="background:${x.col}">${
                x.id + 1
              }</span>H${x.id + 1}</span>
              <div class="biz-ctrl">
                <button class="btn ghost" data-s="cap-step" data-h="${x.id}" data-v="-1">-</button>
                <input id="cap-${x.id}" type="number" min="1" max="500" value="${x.maxPax ?? MAX_PAX}" data-h="${x.id}">
                <button class="btn amb" data-s="cap-step" data-h="${x.id}" data-v="1">+</button>
              </div>
            </div>`
          )
          .join("")}</div>

        <h3>Control house</h3>
        <div class="tabs">${s.h
          .map(
            (x) =>
              `<button class="tab ${x.id === app.sel ? "on" : ""}" style="color:${x.col}" data-s="sel" data-v="${x.id}"><span class="hbadge" style="background:${x.col}">${
                x.id + 1
              }</span>${esc(x.name)}</button>`
          )
          .join("")}</div>
        <div class="pass" style="margin-top:10px">
          <div class="hd" style="background:${selHouse.col}"><span>${esc(selHouse.name)}</span><span>${
            selHouse.fly ? `${selHouse.fly.from} ✈ ${selHouse.fly.to}` : `Gate ${selHouse.at}`
          }</span></div>
          <div class="bd">
            <div><small>Passengers</small><b>${selHouse.pax}/${selHouse.jet ? "∞" : (selHouse.maxPax ?? MAX_PAX)}</b></div>
            <div><small>Business Class</small><b>${selHouse.biz || 0} ($${BIZ})</b></div>
            <div><small>Fuel</small><b>${selHouse.fuel}</b><div class="bar"><i style="width:${selHouse.fuel}%;background:${
              selHouse.fuel < 25 ? "#ff6b5e" : "#46d9a0"
            }"></i></div></div>
            <div><small>Tickets</small><b>${selHouse.tk}</b></div>
          </div>
          <div class="perf"></div>
          <div class="ft">
            <button class="btn amb" data-s="board" ${
              !s.started || selHouse.fly || selHouse.jet || selHouse.picked || getDests(s).includes(selHouse.at) || (!selHouse.jet && selHouse.pax >= (selHouse.maxPax ?? MAX_PAX))
                ? "disabled"
                : ""
            }>Board (${s.p[selHouse.at] ?? 0})</button>
            <button class="btn ghost" data-s="off" ${!s.started || selHouse.fly || !selHouse.pax ? "disabled" : ""}>Let off</button>
          </div>
        </div>

        <h3>Manual rewards (${esc(selHouse.name)})</h3>
        <div class="rew">
          <button class="btn amb" data-s="rew" data-v="tk" data-n="1" ${selHouse.tk >= MAX_TK ? "disabled" : ""}>+1 ticket</button>
          <button class="btn amb" data-s="rew" data-v="fuel" data-n="30">+30 fuel</button>
          <button class="btn amb" data-s="rew" data-v="cap" data-n="1">+1 max pax</button>
        </div>
      </div>

      ${
        !sessMeta.hasSkills
          ? `<div class="staff-head-meta" style="margin-top:10px;border-color:rgba(255,107,94,.5)">
              <span>⚠️ Skills &amp; Auctions are enabled in <b>Demo</b>, <b>Session 3</b>, and <b>Session 4</b> only.</span>
            </div>`
          : ""
      }

      <div class="staff-ctrl staff-skills-panel" style="margin-top:12px">
        <h3>🔨 1. Skill Auction (Live Countdown + Ranking Chart)</h3>
        <div class="tools" style="margin-bottom:10px;flex-wrap:wrap">
          <select id="sk-au-skill" style="flex:1;min-width:190px" ${auLive ? "disabled" : ""}>
            ${Object.values(SKILLS)
              .map(
                (sk) =>
                  `<option value="${sk.id}" ${app.auctionSkill === sk.id ? "selected" : ""}>${sk.icon} ${esc(sk.name)}</option>`
              )
              .join("")}
          </select>
          <span>Duration</span>
          <input id="sk-au-dur" type="number" min="10" max="300" value="${app.auctionDur}" ${auLive ? "disabled" : ""}>
          <span>sec</span>
        </div>
        <div class="rew">
          <button class="btn amb" data-sk="au-start" ${!sessMeta.hasSkills || auLive ? "disabled" : ""}>🔨 Start Auction</button>
          <button class="btn" data-sk="au-end" ${!auLive ? "disabled" : ""}>End Now</button>
          <button class="btn danger" data-sk="au-cancel" ${!au ? "disabled" : ""}>Cancel</button>
        </div>
        ${auStatusHtml}
        <div class="sk-money-bar">${s.h
          .map(
            (x) =>
              `<span><span class="hbadge" style="background:${x.col}">${x.id + 1}</span>$${x.money}</span>`
          )
          .join("")}</div>
      </div>

      <div class="staff-ctrl">
        <h3>🎯 2. Direct Grant / Revoke Skill (Non-Auction)</h3>
        <div class="tabs">${s.h
          .map(
            (x) =>
              `<button class="tab ${x.id === app.skillHouse ? "on" : ""}" style="color:${x.col}" data-sk="sk-house" data-v="${
                x.id
              }">${esc(x.name)}${x.skills?.length ? ` (${x.skills.length})` : ""}</button>`
          )
          .join("")}</div>
        <p class="mute" style="margin:8px 0;font-size:13px">${esc(skHouse.name)} active skills: ${
          curSk.length
            ? curSk
                .map(
                  (id) =>
                    `<span class="sk-chip">${SKILLS[id]?.icon || ""} ${esc(SKILLS[id]?.name || id)} <button class="sk-x" data-sk="revoke" data-v="${id}" aria-label="Revoke">×</button></span>`
                )
                .join("")
            : "None (hidden on #play)"
        }</p>
        <div class="rew">
          ${Object.values(SKILLS)
            .map(
              (sk) =>
                `<button class="btn amb" data-sk="grant" data-v="${sk.id}" ${
                  !sessMeta.hasSkills || curSk.includes(sk.id) ? "disabled" : ""
                }>${sk.icon} + ${esc(sk.name)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="staff-ctrl">
        <h3>🛩️ 4. Session 5 Attack Jet (เครื่องบินโจมตี · ∞ Cap · Clash Steal)</h3>
        <p class="mute" style="margin:0 0 10px;font-size:13px">${
          sessMeta.hasJet
            ? "Toggle Attack Jet per house: Jet shape, unlimited pax, steals all rival pax on clash, cannot board at airports."
            : "🔒 Locked until Session 5 (available after Session 4 finishes, or in Demo)."
        }</p>
        <div class="jet-grid">${s.h
          .map(
            (x) =>
              `<button class="btn ${x.jet ? "danger" : "ghost"}" data-sk="toggle-jet" data-v="${x.id}" ${
                !sessMeta.hasJet ? "disabled" : ""
              }><span class="hbadge" style="background:${x.col}">${x.id + 1}</span>${esc(x.name)}: ${
                x.jet ? "🛩️ JET ON" : "Standard"
              }</button>`
          )
          .join("")}</div>
      </div>

      <div class="staff-ctrl">
        <h3>🎅 5. Santa Clash Quest (Random in Demo / Session 3–4)</h3>
        <p class="mute" style="margin:0 0 8px;font-size:13px">${
          s.sc
            ? `🔴 Live: ${esc(s.h[s.sc.house]?.name)} at ${s.sc.at} (${s.sc.taps}/${s.sc.target} taps)`
            : sessMeta.hasSkills || s.sid === "demo" || s.sid === "s3" || s.sid === "s4"
              ? "Auto-triggers every 75–120s (weighted Option B across all houses). Fail = lose 50% passengers."
              : "Active only in Demo, Session 3, and Session 4."
        }</p>
        <div class="tools" style="margin-bottom:8px;flex-wrap:wrap">
          <span>Target</span>
          <input id="sk-sc-target" type="number" min="10" max="300" value="${s.scCfg?.target ?? 100}">
          <span>taps in</span>
          <input id="sk-sc-dur" type="number" min="5" max="30" value="${s.scCfg?.durSec ?? 10}">
          <span>sec</span>
          <button class="btn ghost" data-sk="sc-save">Save</button>
        </div>
        <div class="rew">
          <button class="btn ${s.scCfg?.enabled !== false ? "amb" : "ghost"}" data-sk="sc-toggle">Auto Santa: ${
            s.scCfg?.enabled !== false ? "ON" : "OFF"
          }</button>
          <button class="btn danger" data-sk="sc-trigger" ${
            !(s.sid === "demo" || s.sid === "s3" || s.sid === "s4") || !s.started || Boolean(s.sc) ? "disabled" : ""
          }>🎅 Trigger Santa Clash Now</button>
        </div>
      </div>

      <div class="staff-ctrl">
        <h3>✨ 3. Special Gold Event Banner (Main Dashboard)</h3>
        <div class="tools" style="margin-bottom:8px">
          <select id="ev-skill" style="flex:1;min-width:180px">
            ${Object.values(SKILLS)
              .map(
                (sk) =>
                  `<option value="${sk.id}" ${app.skillEvSelect === sk.id ? "selected" : ""}>${sk.icon} ${esc(sk.name)}</option>`
              )
              .join("")}
          </select>
        </div>
        <textarea id="ev-text" rows="2" style="width:100%;margin-bottom:8px" placeholder="พิมพ์ข้อความเควสพิเศษที่จะแสดงในกรอบสีทองบนหน้า Dashboard หลัก...">${esc(
          app.skillEvText
        )}</textarea>
        <div class="rew">
          <button class="btn amb" data-sk="ev-show" ${!sessMeta.hasSkills ? "disabled" : ""}>✨ Broadcast Gold Event</button>
          <button class="btn ghost" data-sk="ev-clear" ${!s.ev ? "disabled" : ""}>Close Event</button>
        </div>
        ${
          s.ev && SKILLS[s.ev.skill]
            ? `<div class="staff-head-meta" style="border-color:rgba(255,184,28,.55);margin-top:10px">
                <span>🟢 Live on Host: <b>${SKILLS[s.ev.skill].icon} ${esc(SKILLS[s.ev.skill].name)}</b> — ${esc(s.ev.text)}</span>
              </div>`
            : ""
        }
      </div>

      <div class="staff-ctrl">
        <h3>🏆 6. OBS Leaderboard Announcement (16:9 · 1920×1080)</h3>
        <p class="mute" style="margin:0 0 10px;font-size:13px">
          Status: <b>${
            s.lbReveal?.mode === "auto"
              ? "Auto Revealing (Rank 1 → 6)"
              : s.lbReveal?.mode === "step"
                ? `Step Reveal (${s.lbReveal.count || 0}/${s.h.length})`
                : "Ready (House names at bar heads)"
          }</b>
        </p>
        <div class="rew">
          <button class="btn amb" data-s="lb-auto">🎬 Reveal All (Auto)</button>
          <button class="btn on" data-s="lb-step" ${
            s.lbReveal?.mode === "step" && (s.lbReveal?.count || 0) >= s.h.length ? "disabled" : ""
          }>⏭️ Reveal Next (${s.lbReveal?.mode === "step" ? Math.min(s.h.length, (s.lbReveal?.count || 0) + 1) : 1}/${s.h.length})</button>
          <button class="btn ghost" data-s="lb-all">👁️ Show All</button>
          <button class="btn danger" data-s="lb-reset">🔄 Reset / Hide</button>
        </div>
        <div class="rew" style="margin-top:8px">
          <button class="btn ghost" data-s="copy-leaderboard">📋 Copy #leaderboard (OBS 1920×1080)</button>
          <a href="#leaderboard" target="_blank" class="btn ghost">↗ Open Leaderboard</a>
        </div>
      </div>
    </div>`;
  }

  if (auLive) {
    const atl = $("#sk-au-tl");
    if (atl) atl.textContent = fmtTime(getAuctionLeft(s));
    syncAuctionChart($("#sk-au-chart"), s, au);
  }
}

const SANTA_SLEIGH_SVG = `<div class="sleigh-inner"><svg viewBox="0 0 160 66" width="138" height="58">
  <path d="M12 48c8 5 36 5 46-2M8 52h50c4 0 7-3 7-6" fill="none" stroke="#ffb81c" stroke-width="3" stroke-linecap="round"/>
  <path d="M14 28c0 12 6 18 18 18h22c6 0 10-5 10-12v-6H14z" fill="#d62828" stroke="#ffb81c" stroke-width="2"/>
  <rect x="20" y="20" width="12" height="10" rx="3" fill="#22c55e"/>
  <rect x="33" y="18" width="15" height="14" rx="5" fill="#d62828"/>
  <circle cx="40" cy="14" r="6" fill="#fde2c4"/>
  <path d="M35 14c0 4 2.5 7 5 7s5-3 5-7c-1.5 1.5-3 2-5 2s-3.5-.5-5-2z" fill="#ffffff"/>
  <path d="M34 11l6-8 7 8z" fill="#d62828"/>
  <circle cx="40" cy="3" r="2.2" fill="#ffffff"/>
  <path d="M58 34c18 1 32-3 46-7" fill="none" stroke="#fde68a" stroke-width="1.8" stroke-dasharray="4 2"/>
  <g transform="translate(102 18)">
    <ellipse cx="16" cy="20" rx="14" ry="7" fill="#92400e"/>
    <path d="M24 16l8-8 6 2-4 10z" fill="#92400e"/>
    <path d="M29 8l-3-7M29 8l3-6M32 6l4-4" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/>
    <circle cx="38" cy="10" r="2.8" fill="#ef4444"/>
    <path d="M6 25l-7 8M12 26l-4 9M22 26l6 8M27 25l9 6" stroke="#78350f" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="2" cy="18" r="3" fill="#fde68a"/>
  </g>
</svg></div>`;

const xmas = {
  active: false,
  raf: 0,
  flakes: [],
  snowH: 10,
  santaTimer: null,
  extraTimer: null,
};

function spawnFlyingSanta() {
  if (!xmas.active) return;
  const wrap = $("#xmas-santas");
  if (!wrap || wrap.children.length >= 3) return;
  const el = document.createElement("div");
  const rtl = Math.random() < 0.45;
  const dur = (10 + Math.random() * 6).toFixed(2);
  const top = (8 + Math.random() * 60).toFixed(1);
  const sc = (0.72 + Math.random() * 0.4).toFixed(2);
  el.className = `xmas-sleigh${rtl ? " rtl" : ""}`;
  el.style.top = `${top}%`;
  el.style.setProperty("--dur", `${dur}s`);
  el.style.setProperty("--sc", sc);
  el.innerHTML = SANTA_SLEIGH_SVG;
  wrap.append(el);
  const cleanup = () => el.remove();
  el.addEventListener("animationend", cleanup, { once: true });
  setTimeout(cleanup, (Number(dur) + 1) * 1000);
}

function scheduleNextSanta() {
  if (!xmas.active) return;
  spawnFlyingSanta();
  if (Math.random() < 0.45) {
    clearTimeout(xmas.extraTimer);
    xmas.extraTimer = setTimeout(spawnFlyingSanta, 1800 + Math.random() * 2200);
  }
  const nextDelay = (12 + Math.random() * 13) * 1000;
  xmas.santaTimer = setTimeout(scheduleNextSanta, nextDelay);
}

function stepSnow() {
  if (!xmas.active) return;
  const canvas = $("#xmas-snow");
  if (!canvas) return;
  const w = (canvas.width = window.innerWidth);
  const h = (canvas.height = window.innerHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  if (xmas.flakes.length === 0) {
    for (let i = 0; i < 65; i++) {
      xmas.flakes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 1.5 + Math.random() * 3.2,
        vy: 0.6 + Math.random() * 1.4,
        vx: -0.4 + Math.random() * 0.8,
        a: 0.4 + Math.random() * 0.55,
      });
    }
  }
  ctx.clearRect(0, 0, w, h);
  for (const f of xmas.flakes) {
    f.x += f.vx + Math.sin(f.y * 0.015) * 0.35;
    f.y += f.vy;
    if (f.y > h - xmas.snowH) {
      f.y = -6;
      f.x = Math.random() * w;
      if (xmas.snowH < 26) {
        xmas.snowH = Math.min(26, xmas.snowH + 0.025);
        const bank = $("#xmas-snowbank");
        if (bank) bank.style.height = `${xmas.snowH.toFixed(1)}px`;
      }
    }
    if (f.x < -8) f.x = w + 8;
    else if (f.x > w + 8) f.x = -8;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${f.a})`;
    ctx.fill();
  }
  xmas.raf = requestAnimationFrame(stepSnow);
}

function syncXmasTheme(s) {
  const want = (role === "host" || role === "team") && (s?.sid === "demo" || s?.sid === "s3" || s?.sid === "s4");
  document.body.classList.toggle("xmas", want);
  const layer = $("#xmas-layer");
  if (layer) layer.hidden = !want;
  if (want === xmas.active) return;
  xmas.active = want;
  if (want) {
    xmas.snowH = 10;
    const bank = $("#xmas-snowbank");
    if (bank) bank.style.height = "10px";
    xmas.flakes = [];
    cancelAnimationFrame(xmas.raf);
    xmas.raf = requestAnimationFrame(stepSnow);
    clearTimeout(xmas.santaTimer);
    clearTimeout(xmas.extraTimer);
    xmas.santaTimer = setTimeout(scheduleNextSanta, 1500);
  } else {
    cancelAnimationFrame(xmas.raf);
    clearTimeout(xmas.santaTimer);
    clearTimeout(xmas.extraTimer);
    const wrap = $("#xmas-santas");
    if (wrap) wrap.innerHTML = "";
  }
}

function medalSvg(rank) {
  const palettes = {
    1: { c1: "#fff3a1", c2: "#fbbf24", c3: "#b45309", txt: "#78350f" },
    2: { c1: "#ffffff", c2: "#cbd5e1", c3: "#64748b", txt: "#1e293b" },
    3: { c1: "#fed7aa", c2: "#d97706", c3: "#7c2d12", txt: "#431407" },
  };
  const p = palettes[rank];
  if (!p) return "";
  const gid = `lb-mg-${rank}`;
  const rid = `lb-mr-${rank}`;
  return `<svg viewBox="0 0 120 130" width="118" height="118" aria-hidden="true">
    <defs>
      <linearGradient id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${p.c1}"/>
        <stop offset="50%" stop-color="${p.c2}"/>
        <stop offset="100%" stop-color="${p.c3}"/>
      </linearGradient>
      <linearGradient id="${rid}" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ef4444"/>
        <stop offset="100%" stop-color="#991b1b"/>
      </linearGradient>
    </defs>
    <polygon points="36,74 14,120 34,114 44,126 58,84" fill="url(#${rid})"/>
    <polygon points="84,74 106,120 86,114 76,126 62,84" fill="url(#${rid})"/>
    <circle cx="60" cy="52" r="42" fill="url(#${gid})" stroke="${p.c1}" stroke-width="3"/>
    <circle cx="60" cy="52" r="34" fill="none" stroke="${p.c3}" stroke-width="2.5" stroke-dasharray="4 3" opacity="0.7"/>
    <circle cx="60" cy="52" r="29" fill="url(#${gid})" stroke="${p.c1}" stroke-width="1.5"/>
    <text x="60" y="65" text-anchor="middle" font-size="40" font-weight="900" fill="${p.txt}" font-family="system-ui,-apple-system,sans-serif">${rank}</text>
  </svg>`;
}

function scaleLeaderboardStage() {
  const stage = $("#lb-stage");
  if (!stage) return;
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.transform = `scale(${scale})`;
}

function animateMoneyValue(el, target) {
  if (!el) return;
  const endVal = Math.max(0, Math.round(Number(target) || 0));
  const t0 = performance.now();
  const dur = 750;
  function step(now) {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = Math.round(endVal * eased);
    el.textContent = `$${val.toLocaleString()}`;
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function clearLbTimers() {
  for (const id of app.lbTimers) clearTimeout(id);
  app.lbTimers = [];
}

function renderLeaderboard() {
  const s = app.state;
  const el = $("#leaderboardp");
  if (!el) return;
  if (!s) {
    if (!app.lbStageBuilt) {
      el.innerHTML = `<div class="lb-stage" id="lb-stage"><div class="lb-session-tag">Connecting...</div></div>`;
      scaleLeaderboardStage();
    }
    return;
  }

  if (!app.lbStageBuilt) {
    app.lbStageBuilt = true;
    const sessMeta = getSessionMeta(s.sid);
    el.innerHTML = `<div class="lb-stage" id="lb-stage">
      <div class="lb-session-tag" id="lb-sess-tag">${esc(sessMeta.label)}</div>
      <div class="lb-rows" id="lb-rows">
        ${s.h
          .map(
            (h) => `<div class="lb-row" data-hid="${h.id}" style="transform:translateY(${h.id * 126}px)">
              <div class="lb-medal" data-lb-medal></div>
              <div class="lb-bar" data-lb-bar style="width:340px">
                <div class="lb-head">
                  <span class="lb-hnum" style="background:${h.col}">${h.id + 1}</span>
                  <span class="lb-hname">${esc(h.name)}</span>
                </div>
                <span class="lb-money" data-lb-money>$0</span>
              </div>
            </div>`
          )
          .join("")}
      </div>
    </div>`;
    scaleLeaderboardStage();
  }

  const sessTag = $("#lb-sess-tag");
  if (sessTag) sessTag.textContent = getSessionMeta(s.sid).label;

  const rev = s.lbReveal || { mode: "idle", count: 0, ts: 0 };
  const ranked = [...s.h].sort((a, b) => b.money - a.money || a.id - b.id);
  const maxMoney = Math.max(...ranked.map((x) => x.money), 0);
  const minW = 440;
  const maxW = 1440;

  const trigKey = `${rev.mode}:${rev.count}:${rev.ts}`;
  const isNewTrigger = trigKey !== app.lbLastTrigger;
  if (isNewTrigger) app.lbLastTrigger = trigKey;

  if (rev.mode === "idle") {
    clearLbTimers();
    app.lbRevealedSet.clear();
    for (const h of s.h) {
      const row = el.querySelector(`.lb-row[data-hid="${h.id}"]`);
      if (!row) continue;
      row.classList.remove("revealed", "rank-1", "rank-2", "rank-3");
      row.style.transform = `translateY(${h.id * 126}px)`;
      const bar = row.querySelector("[data-lb-bar]");
      const medal = row.querySelector("[data-lb-medal]");
      const moneyEl = row.querySelector("[data-lb-money]");
      if (bar) bar.style.width = "340px";
      if (medal) medal.innerHTML = "";
      if (moneyEl) moneyEl.textContent = "$0";
    }
    return;
  }

  ranked.forEach((h, rankIdx) => {
    const row = el.querySelector(`.lb-row[data-hid="${h.id}"]`);
    if (!row) return;
    row.style.transform = `translateY(${rankIdx * 126}px)`;
    row.classList.remove("rank-1", "rank-2", "rank-3");
    if (rankIdx < 3) row.classList.add(`rank-${rankIdx + 1}`);
  });

  const revealRow = (h, rankIdx) => {
    const row = el.querySelector(`.lb-row[data-hid="${h.id}"]`);
    if (!row) return;
    const targetW = maxMoney > 0 ? Math.round(minW + (h.money / maxMoney) * (maxW - minW)) : minW;
    const bar = row.querySelector("[data-lb-bar]");
    const medal = row.querySelector("[data-lb-medal]");
    const moneyEl = row.querySelector("[data-lb-money]");
    if (medal) medal.innerHTML = rankIdx < 3 ? medalSvg(rankIdx + 1) : "";
    row.classList.add("revealed");
    if (bar) bar.style.width = `${targetW}px`;
    if (!app.lbRevealedSet.has(h.id)) {
      app.lbRevealedSet.add(h.id);
      animateMoneyValue(moneyEl, h.money);
    } else if (moneyEl) {
      moneyEl.textContent = `$${Math.round(h.money).toLocaleString()}`;
    }
  };

  if (rev.mode === "auto") {
    if (isNewTrigger) {
      clearLbTimers();
      app.lbRevealedSet.clear();
      ranked.forEach((h) => {
        const row = el.querySelector(`.lb-row[data-hid="${h.id}"]`);
        if (!row) return;
        row.classList.remove("revealed");
        const bar = row.querySelector("[data-lb-bar]");
        const medal = row.querySelector("[data-lb-medal]");
        if (bar) bar.style.width = "340px";
        if (medal) medal.innerHTML = "";
      });
      ranked.forEach((h, rankIdx) => {
        const tid = setTimeout(() => revealRow(h, rankIdx), 450 + rankIdx * 650);
        app.lbTimers.push(tid);
      });
    }
  } else if (rev.mode === "step") {
    clearLbTimers();
    ranked.forEach((h, rankIdx) => {
      if (rankIdx < rev.count) {
        revealRow(h, rankIdx);
      } else {
        app.lbRevealedSet.delete(h.id);
        const row = el.querySelector(`.lb-row[data-hid="${h.id}"]`);
        if (!row) return;
        row.classList.remove("revealed");
        const bar = row.querySelector("[data-lb-bar]");
        const medal = row.querySelector("[data-lb-medal]");
        if (bar) bar.style.width = "340px";
        if (medal) medal.innerHTML = "";
      }
    });
  }
}

function render() {
  if (role === "leaderboard") {
    renderLeaderboard();
    return;
  }
  syncXmasTheme(app.state);
  if (role === "host") renderHost();
  else if (role === "team") renderTeam();
  else if (role === "control") renderControl();
  else renderStaff();
  if (app.state) processSkillFx(app.state);
}

function updateConnBadge() {
  const b = $("#conn-badge");
  if (!b) return;
  if (app.state?.paused) {
    b.hidden = false;
    b.className = "badge warn";
    b.textContent = "PAUSED";
  } else if (app.conn === "open") {
    b.hidden = true;
  } else {
    b.hidden = false;
    b.className = "badge off";
    b.textContent = "Reconnecting...";
  }
}

// Host actions
document.addEventListener("pointerdown", (e) => {
  const t = e.target.closest("[data-a]");
  if (!t || t.disabled) return;
  e.preventDefault();
  const a = t.dataset.a;
  const v = t.dataset.v;
  if (a === "sel") {
    app.sel = Number(v);
    renderHost();
  } else if (a === "tap") {
    send({ type: "tap", house: Number(v) });
  }
});

// Team actions
document.addEventListener("pointerdown", (e) => {
  const t = e.target.closest("[data-t]");
  if (!t || t.disabled) return;
  e.preventDefault();
  const a = t.dataset.t;
  const v = t.dataset.v;
  if (a === "pick") {
    app.myHouse = Number(v);
    app.pendingFly = null;
    teamMap?.setSelectedAp(null);
    app.teamSc = false;
    app.teamErr = "";
    try {
      localStorage.setItem("skh", v);
    } catch {
      // Ignore
    }
    renderTeam();
  } else if (a === "chg") {
    app.myHouse = null;
    app.pendingFly = null;
    teamMap?.setSelectedAp(null);
    app.lastTeamKey = "";
    renderTeam();
  } else if (a === "fly") {
    if (app.myHouse === null) return;
    app.pendingFly = null;
    teamMap?.setSelectedAp(null);
    app.teamErr = "";
    send({ type: "fly", house: app.myHouse, to: v });
  } else if (a === "tap") {
    if (app.myHouse === null) return;
    app.localTaps++;
    const b = $("#tcnt");
    if (b) b.textContent = String(app.localTaps);
    const sc = app.state?.sc;
    if (sc && sc.house === app.myHouse) {
      const pct = Math.min(100, Math.round((app.localTaps / Math.max(1, sc.target)) * 100));
      const bar = $("#t-sc-bar");
      if (bar) bar.style.width = `${pct}%`;
      const lbl = $("#t-sc-lbl");
      if (lbl) lbl.textContent = `${app.localTaps} / ${sc.target}`;
    }
    send({ type: "tap", house: app.myHouse });
  } else if (a === "use-skill") {
    if (app.myHouse === null) return;
    app.teamErr = "";
    const payload = { type: "useSkill", house: app.myHouse, skill: v };
    if (v === "trap") {
      payload.at = $("#trap-ap")?.value || app.trapAp || getDests(app.state)[0];
    }
    send(payload);
  } else if (a === "bid-preset") {
    if (app.myHouse === null || !app.state?.au) return;
    const H = app.state.h[app.myHouse];
    const inp = $("#t-bid-input");
    if (!H || !inp) return;
    let nextVal = 0;
    if (v === "beat") {
      const top = getAuctionRanking(app.state, app.state.au)[0]?.amount || 0;
      nextVal = Math.min(H.money, top + 100);
    } else {
      const cur = Math.max(0, Math.floor(Number(inp.value) || 0));
      nextVal = Math.min(H.money, cur + Number(v));
    }
    inp.value = String(nextVal);
    app.bidDraft = String(nextVal);
  } else if (a === "bid-submit") {
    if (app.myHouse === null) return;
    const inp = $("#t-bid-input");
    const amt = Math.floor(Number(inp?.value || app.bidDraft) || 0);
    app.teamErr = "";
    inp?.blur();
    send({ type: "bid", house: app.myHouse, amount: amt });
  }
});

// Control / Skills console actions (#control)
document.addEventListener("pointerdown", (e) => {
  const t = e.target.closest("[data-sk]");
  if (!t || t.disabled) return;
  e.preventDefault();
  const a = t.dataset.sk;
  const v = t.dataset.v;
  if (a === "sk-house") {
    app.skillHouse = Number(v);
    renderControl();
  } else if (a === "grant") {
    send({ type: "grantSkill", house: app.skillHouse, skill: v });
  } else if (a === "revoke") {
    send({ type: "revokeSkill", house: app.skillHouse, skill: v });
  } else if (a === "toggle-jet") {
    send({ type: "setJet", house: Number(v) });
  } else if (a === "sc-toggle") {
    send({ type: "setSantaCfg", enabled: !(app.state?.scCfg?.enabled !== false) });
  } else if (a === "sc-save") {
    const target = Math.max(10, Math.min(300, Math.floor(Number($("#sk-sc-target")?.value) || 100)));
    const durSec = Math.max(5, Math.min(30, Math.floor(Number($("#sk-sc-dur")?.value) || 10)));
    $("#sk-sc-target")?.blur();
    $("#sk-sc-dur")?.blur();
    send({ type: "setSantaCfg", target, durSec });
  } else if (a === "sc-trigger") {
    send({ type: "triggerSanta" });
  } else if (a === "au-start") {
    const sk = $("#sk-au-skill")?.value || app.auctionSkill;
    const dur = Math.max(10, Math.min(300, Math.floor(Number($("#sk-au-dur")?.value || app.auctionDur) || 60)));
    app.auctionSkill = sk;
    app.auctionDur = dur;
    $("#sk-au-skill")?.blur();
    $("#sk-au-dur")?.blur();
    send({ type: "startAuction", skill: sk, dur });
  } else if (a === "au-end") {
    send({ type: "endAuction" });
  } else if (a === "au-cancel") {
    send({ type: "cancelAuction" });
  } else if (a === "ev-show") {
    const sk = $("#ev-skill")?.value || app.skillEvSelect;
    const txt = ($("#ev-text")?.value ?? app.skillEvText).trim();
    app.skillEvSelect = sk;
    app.skillEvText = txt;
    $("#ev-text")?.blur();
    $("#ev-skill")?.blur();
    if (!txt) {
      showToast("Please enter event text first");
      return;
    }
    send({ type: "skillEvent", skill: sk, text: txt });
  } else if (a === "ev-clear") {
    $("#ev-text")?.blur();
    $("#ev-skill")?.blur();
    send({ type: "skillEvent", clear: true });
  }
});

// Staff actions
document.addEventListener("pointerdown", (e) => {
  const t = e.target.closest("[data-s]");
  if (!t || t.disabled) return;
  e.preventDefault();
  const a = t.dataset.s;
  const v = t.dataset.v;
  const n = t.dataset.n;
  if (a === "role") {
    app.staffRole = v;
    app.staffMsg = "";
    try {
      localStorage.setItem("skr", v);
    } catch {
      // Ignore
    }
    renderStaff();
  } else if (a === "chg") {
    app.staffRole = null;
    app.staffMsg = "";
    app.fuelGame.phase = "idle";
    stopCapTimer();
    app.capGame.phase = "idle";
    renderFuelOverlay();
    renderCapOverlay();
    renderStaff();
  } else if (a === "give") {
    send({ type: "grant", house: Number(v), kind: app.staffRole, amount: Number(n) });
  } else if (a === "switch-sess") {
    send({ type: "switchSession", sessionId: v });
  } else if (a === "save-cp") {
    send({ type: "saveCheckpoint" });
  } else if (a === "sel") {
    app.sel = Number(v);
    render();
  } else if (a === "rew") {
    send({ type: "grant", house: app.sel, kind: v, amount: Number(n) });
  } else if (a === "board" || a === "off") {
    send({ type: a, house: app.sel });
  } else if (a === "fly") {
    const hId = t.dataset.h !== undefined ? Number(t.dataset.h) : app.sel;
    send({ type: "fly", house: hId, to: v });
  } else if (a === "set-rate") {
    send({ type: "setSpawn", rateScale: Number(v) });
  } else if (a === "rate-step") {
    const cur = Number(app.state?.rateScale ?? 1) || 1;
    const next = Math.round(Math.max(0.1, Math.min(20, cur + Number(v))) * 100) / 100;
    send({ type: "setSpawn", rateScale: next });
  } else if (a === "set-wait") {
    send({ type: "setSpawn", maxWait: Number(v) });
  } else if (a === "biz-step") {
    const hId = Number(t.dataset.h);
    const cur = app.state?.h[hId]?.biz || 0;
    send({ type: "setBiz", house: hId, amount: Math.max(0, cur + Number(v)) });
  } else if (a === "cap-step") {
    const hId = Number(t.dataset.h);
    const cur = app.state?.h[hId]?.maxPax ?? MAX_PAX;
    send({ type: "setMaxPax", house: hId, amount: Math.max(1, cur + Number(v)) });
  } else if (a === "newm") {
    send({ type: "newMission" });
  } else if (a === "start") {
    send({ type: "start" });
  } else if (a === "pause") {
    send({ type: app.state?.paused ? "resume" : "pause" });
  } else if (a === "last-round") {
    send({ type: "setLastRound", lastRound: !app.state?.lastRound });
  } else if (a === "toggle-mute") {
    send({ type: "setAudio", muted: !app.state?.audio?.muted });
  } else if (a === "test-audio") {
    send({ type: "testAudio" });
  } else if (a === "reset") {
    const meta = getSessionMeta(app.state?.sid);
    if (meta.isDemo) {
      if (confirm("Reset Demo session?")) send({ type: "reset" });
    } else {
      openResetModal();
    }
  } else if (a === "fhouse") {
    app.fuelGame.house = Number(v);
    app.fuelGame.last = null;
    renderStaff();
  } else if (a === "fstart") {
    app.fuelGame.phase = "ready";
    app.fuelGame.t0 = 0;
    app.fuelGame.last = null;
    renderFuelOverlay();
    renderStaff();
  } else if (a === "fbtn") {
    if (app.fuelGame.phase === "ready") {
      app.fuelGame.phase = "running";
      app.fuelGame.t0 = performance.now();
      renderFuelOverlay();
    } else if (app.fuelGame.phase === "running") {
      const sec = (performance.now() - app.fuelGame.t0) / 1000;
      const fuel = calcFuelFromTimer(sec);
      const house = app.fuelGame.house;
      app.fuelGame.phase = "result";
      app.fuelGame.last = { house, sec, fuel };
      if (fuel > 0) send({ type: "grant", house, kind: "fuel", amount: fuel });
      else app.staffMsg = `Stopped at ${sec.toFixed(2)}s (+0 fuel)`;
      renderFuelOverlay();
      renderStaff();
    }
  } else if (a === "fclose") {
    app.fuelGame.phase = "idle";
    renderFuelOverlay();
    renderStaff();
  } else if (a === "chouse") {
    app.capGame.house = Number(v);
    app.capGame.last = null;
    renderStaff();
  } else if (a === "cstart") {
    startCapGame();
  } else if (a === "copt") {
    const cg = app.capGame;
    if (cg.phase !== "select") return;
    const choice = Number(v);
    if (cg.picked.includes(choice)) return;
    const expected = cg.seq[cg.picked.length];
    if (choice !== expected) {
      const house = cg.house;
      const hName = app.state?.h[house]?.name || `House ${house + 1}`;
      cg.phase = "result";
      cg.last = { house, correct: cg.picked.length, gain: 0 };
      app.staffMsg = `${hName} missed (${cg.picked.length}/6, +0 max pax)`;
      renderCapOverlay();
      renderStaff();
      return;
    }
    cg.picked.push(choice);
    if (cg.picked.length === cg.seq.length) {
      const house = cg.house;
      cg.phase = "result";
      cg.last = { house, correct: 6, gain: 1 };
      send({ type: "grant", house, kind: "cap", amount: 1 });
      renderCapOverlay();
      renderStaff();
    } else {
      renderCapOverlay();
    }
  } else if (a === "cclose") {
    stopCapTimer();
    app.capGame.phase = "idle";
    renderCapOverlay();
    renderStaff();
  } else if (a === "lb-auto") {
    send({ type: "setLeaderboard", action: "auto" });
  } else if (a === "lb-step") {
    send({ type: "setLeaderboard", action: "step" });
  } else if (a === "lb-all") {
    send({ type: "setLeaderboard", action: "all" });
  } else if (a === "lb-reset") {
    send({ type: "setLeaderboard", action: "reset" });
  } else if (a === "copy-play" || a === "copy-staff" || a === "copy-control" || a === "copy-leaderboard") {
    const hash =
      a === "copy-play"
        ? "#play"
        : a === "copy-control"
          ? "#control"
          : a === "copy-leaderboard"
            ? "#leaderboard"
            : "#staff";
    const link = `${location.origin}${location.pathname}${location.search}${hash}`;
    navigator.clipboard?.writeText(link).then(() => showToast(`Copied ${hash} link`));
  } else if (a === "copy-house") {
    const p = new URLSearchParams(location.search);
    p.delete("table");
    p.set("house", v);
    const link = `${location.origin}${location.pathname}?${p.toString()}#play`;
    navigator.clipboard?.writeText(link).then(() => showToast(`Copied House ${v} link`));
  } else if (a === "copy-table") {
    const p = new URLSearchParams(location.search);
    p.delete("house");
    p.set("table", v);
    const link = `${location.origin}${location.pathname}?${p.toString()}#staff`;
    navigator.clipboard?.writeText(link).then(() => showToast(`Copied ${ROLES[v]?.n || v} link`));
  }
});

document.addEventListener("keydown", (e) => {
  if (role !== "staff" || app.staffRole !== "fuel" || e.code !== "Space" || e.repeat) return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName)) return;
  e.preventDefault();
  const phase = app.fuelGame.phase;
  const sel = phase === "idle" ? '[data-s="fstart"]' : phase === "result" ? '[data-s="fclose"]' : '[data-s="fbtn"]';
  const btn = document.querySelector(sel);
  if (btn) btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
});

document.addEventListener("input", (e) => {
  if (e.target?.id === "ev-text") app.skillEvText = e.target.value;
  else if (e.target?.id === "t-bid-input") app.bidDraft = e.target.value;
  else if (e.target?.id === "sk-au-dur") app.auctionDur = Math.max(10, Math.min(300, Number(e.target.value) || 60));
  else if (e.target?.id === "ctrl-vol") {
    const lbl = $("#ctrl-vol-lbl");
    if (lbl) lbl.textContent = `${e.target.value}%`;
  }
});

document.addEventListener("change", (e) => {
  if (e.target?.id === "ctrl-vol") {
    send({ type: "setAudio", volume: Math.max(0, Math.min(1, Number(e.target.value) / 100)) });
  } else if (e.target?.id === "s-dur") {
    const dur = Math.max(30, Math.min(3600, Number(e.target.value) || DEFAULT_DUR));
    send({ type: "setDur", dur });
  } else if (e.target?.id === "ev-skill") {
    app.skillEvSelect = e.target.value;
  } else if (e.target?.id === "sk-au-skill") {
    app.auctionSkill = e.target.value;
  } else if (e.target?.id === "trap-ap") {
    app.trapAp = e.target.value;
  } else if (e.target?.id === "spawn-rate") {
    send({ type: "setSpawn", rateScale: Math.max(0.1, Number(e.target.value) || 1) });
  } else if (e.target?.id === "spawn-wait") {
    send({ type: "setSpawn", maxWait: Math.max(0, Math.floor(Number(e.target.value) || 0)) });
  } else if (e.target?.id?.startsWith("biz-")) {
    const hId = Number(e.target.dataset.h);
    send({ type: "setBiz", house: hId, amount: Math.max(0, Math.floor(Number(e.target.value) || 0)) });
  } else if (e.target?.id?.startsWith("cap-")) {
    const hId = Number(e.target.dataset.h);
    send({ type: "setMaxPax", house: hId, amount: Math.max(1, Math.floor(Number(e.target.value) || MAX_PAX)) });
  }
});

function openResetModal() {
  const modal = $("#reset-modal");
  const s = app.state;
  if (!modal || !s) return;
  const meta = getSessionMeta(s.sid);
  const cpSelect = $("#reset-cp");
  const cps = Array.isArray(s.cp) ? s.cp : [];
  const prevLabel = meta.prevSession ? `${getSessionMeta(meta.prevSession).label} (Default)` : "Fresh Start (Day 1)";
  const prevCp = meta.prevSession ? cps.find((c) => c.sessionId === meta.prevSession) : null;

  const opts = [`<option value="${prevCp ? prevCp.id : ""}">Previous: ${esc(prevLabel)}</option>`];
  for (const cp of cps) {
    if (prevCp && cp.id === prevCp.id) continue;
    opts.push(`<option value="${cp.id}">${esc(cp.label)} (${esc(getSessionMeta(cp.sessionId).label)})</option>`);
  }
  cpSelect.innerHTML = opts.join("");
  $("#reset-title").textContent = `Reset ${meta.label}`;
  $("#reset-err").textContent = "";
  $("#reset-pin").value = "";
  modal.querySelector('input[name="rmode"][value="checkpoint"]').checked = true;
  modal.hidden = false;
  $("#reset-pin").focus();
}

$("#reset-cancel")?.addEventListener("click", () => {
  const modal = $("#reset-modal");
  if (modal) modal.hidden = true;
});

$("#reset-form")?.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const modal = $("#reset-modal");
  const mode = modal.querySelector('input[name="rmode"]:checked')?.value || "checkpoint";
  const cpId = Number($("#reset-cp")?.value) || 0;
  const pin = $("#reset-pin")?.value || "";
  $("#reset-err").textContent = "";
  send({ type: "reset", mode, checkpointId: cpId, pin });
});

// Smooth 60fps plane flight interpolation
function animLoop() {
  const s = app.state;
  if (s && !s.paused && s.h.some((h) => h.fly)) {
    const now = serverNow();
    if (role === "host" && hostMap) hostMap.syncPlanes(s, app.sel, now);
    else if (role === "team" && teamMap && app.myHouse !== null) teamMap.syncPlanes(s, app.myHouse, now);
  }
  requestAnimationFrame(animLoop);
}
requestAnimationFrame(animLoop);

// Smooth lightweight timer tick (no DOM rebuild)
setInterval(() => {
  const s = app.state;
  if (!s) return;
  if (!s.started && s.countdownEnd) {
    if (role === "host") renderCountdown();
    else if (role === "team") renderTeam();
    return;
  }
  if (!s.paused && s.au && !s.au.result) {
    const aLeft = getAuctionLeft(s);
    if (role === "host") {
      const atl = $("#au-tl");
      if (atl) {
        atl.textContent = fmtTime(aLeft);
        atl.classList.toggle("hot", aLeft <= 10);
      }
    } else if (role === "control") {
      const atl = $("#sk-au-tl");
      if (atl) {
        atl.textContent = fmtTime(aLeft);
        atl.classList.toggle("hot", aLeft <= 10);
      }
    } else if (role === "team") {
      const atl = $("#t-au-tl");
      if (atl) atl.textContent = fmtTime(aLeft);
    }
  }
  if (!s.started || s.paused) return;
  const left = getTimerLeft(s);
  if (role === "host") {
    const tl = $("#tl");
    if (tl) tl.textContent = fmtTime(left);
    $("#timer")?.classList.toggle("hot", left < 30);
    const cs = Array.isArray(s.cs) ? s.cs : s.c ? [s.c] : [];
    for (const c of cs) {
      const ovt = document.querySelector(`[data-ovt="${CSS.escape(c.k)}"]`);
      if (ovt) ovt.textContent = String(Math.max(0, Math.ceil((c.end - serverNow()) / 1000)));
    }
    if (s.sc) {
      const ovt = document.querySelector(`[data-ovt="${CSS.escape(s.sc.k)}"]`);
      if (ovt) ovt.textContent = String(Math.max(0, Math.ceil((s.sc.end - serverNow()) / 1000)));
    }
  } else if (role === "team") {
    const tl = $("#t-tl");
    if (tl) tl.textContent = fmtTime(left);
    if (s.sc && s.sc.house === app.myHouse) {
      const tm = $("#t-clash-tm");
      if (tm) tm.textContent = String(Math.max(0, Math.ceil((s.sc.end - serverNow()) / 1000)));
    } else {
      const cs = Array.isArray(s.cs) ? s.cs : s.c ? [s.c] : [];
      const myClash = cs.find((x) => x.i.includes(app.myHouse));
      if (myClash) {
        const tm = $("#t-clash-tm");
        if (tm) tm.textContent = String(Math.max(0, Math.ceil((myClash.end - serverNow()) / 1000)));
      }
    }
  } else if (role === "staff" || role === "control") {
    const stl = $("#s-tl");
    if (stl) stl.textContent = fmtTime(left);
  }
}, 100);

async function ensurePin() {
  if (wsRole === "team") return "";
  const key = `skpin_${wsRole}`;
  let pin = sessionStorage.getItem(key) || "";
  const res = await fetch(`/api/auth?role=${wsRole}&pin=${encodeURIComponent(pin)}`);
  if (res.ok) return pin;

  return new Promise((resolve) => {
    const modal = $("#pin-modal");
    const form = $("#pin-form");
    const input = $("#pin-input");
    const err = $("#pin-err");
    $("#pin-title").textContent = wsRole === "host" ? "Host Control PIN" : "Staff Table PIN";
    modal.hidden = false;
    input.focus();

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const candidate = input.value.trim();
      const check = await fetch(`/api/auth?role=${wsRole}&pin=${encodeURIComponent(candidate)}`);
      if (check.ok) {
        sessionStorage.setItem(key, candidate);
        modal.hidden = true;
        err.textContent = "";
        resolve(candidate);
      } else {
        err.textContent = "Wrong PIN. Try again.";
        input.select();
      }
    };
  });
}

async function connect() {
  const pin = await ensurePin();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${location.host}/ws?room=${encodeURIComponent(room)}&role=${wsRole}&pin=${encodeURIComponent(pin)}`;

  app.conn = "connecting";
  updateConnBadge();

  const ws = new WebSocket(wsUrl);
  app.ws = ws;

  ws.addEventListener("open", () => {
    app.conn = "open";
    app.reconnectMs = 500;
    updateConnBadge();
    render();
  });

  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "state") {
      app.state = msg.state;
      app.clockOffset = msg.state.serverNow - Date.now();
      updateConnBadge();
      render();
    } else if (msg.type === "ack") {
      const rm = $("#reset-modal");
      if (rm && !rm.hidden) rm.hidden = true;
      if (role === "staff") {
        app.staffMsg = msg.msg;
        renderStaff();
      } else if (role === "control") {
        app.controlMsg = msg.msg;
        renderControl();
      } else {
        showToast(msg.msg);
        if (typeof msg.msg === "string" && msg.msg.startsWith("🕸️")) {
          for (const d of getDests(app.state)) teamMap?.triggerMapFx({ type: "trap-arm", at: d });
        }
      }
    } else if (msg.type === "err") {
      const rm = $("#reset-modal");
      if (rm && !rm.hidden) {
        const re = $("#reset-err");
        if (re) re.textContent = msg.error;
      } else if (role === "team") {
        app.teamErr = msg.error;
        renderTeam();
      } else {
        showToast(msg.error);
      }
    }
  });

  ws.addEventListener("close", () => {
    app.conn = "closed";
    updateConnBadge();
    render();
    setTimeout(connect, app.reconnectMs);
    app.reconnectMs = Math.min(5000, app.reconnectMs * 1.5);
  });
}

const armBtn = role === "host" ? $("#snd-arm") : null;
const tryUnlock = async () => {
  const ok = await unlockAudio();
  if (armBtn) armBtn.hidden = ok;
};
if (role === "host") {
  unlockAudio().then((ok) => {
    if (armBtn) armBtn.hidden = ok;
  });
  addEventListener("pointerdown", tryUnlock, { passive: true });
  addEventListener("keydown", tryUnlock, { passive: true });
}

if (role === "leaderboard") {
  addEventListener("resize", scaleLeaderboardStage);
}

render();
connect();
