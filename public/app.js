import {
  AP,
  BIZ,
  COL,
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
import { playCountdown, playLaunchSequence, unlockAudio } from "./sfx.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PLANE_PATH =
  "M44 0L28-5H8L-12-38H-24L-16-5H-34L-44-16H-52L-46-3-50 0-46 3-52 16H-44L-34 5H-16L-24 38H-12L8 5H28Z";

const role = location.hash === "#play" ? "team" : location.hash === "#staff" ? "staff" : "host";
document.body.classList.toggle("play", role === "team");
document.body.classList.toggle("staff", role === "staff");
document.body.classList.toggle("lobby", role === "host");
addEventListener("hashchange", () => location.reload());

const room = new URLSearchParams(location.search).get("room") || "main";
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
  staffCtrlOpen: false,
  staffSkillsOpen: false,
  skillHouse: 0,
  skillEvSelect: "warp",
  skillEvText: "",
  staffMsg: "",
  fuelGame: { house: 0, phase: "idle", t0: 0, last: null },
  teamErr: "",
  conn: "connecting",
  clockOffset: 0,
  ws: null,
  reconnectMs: 500,
  localClashKey: "",
  localTaps: 0,
  teamSc: false,
  lastTeamKey: "",
  lastStaffKey: "",
};

try {
  const savedH = localStorage.getItem("skh");
  if (savedH !== null && savedH !== "") app.myHouse = Number(savedH);
  let savedR = localStorage.getItem("skr");
  if (savedR === "biz") savedR = "cap";
  if (savedR && ROLES[savedR]) app.staffRole = savedR;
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
function createMapRenderer(svg, { interactiveTip = false, onAirportClick, onPlaneClick }) {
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
    planesGroup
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

  // Single pulsing ring element moved to active destination without resetting SMIL animate.
  const pulse = svgEl("circle", {
    cx: 0,
    cy: 0,
    r: 30,
    fill: "none",
    stroke: "#ffb81c",
    "stroke-width": "3",
    visibility: "hidden",
    class: "map-live",
  });
  pulse.innerHTML =
    '<animate attributeName="r" values="22;42;22" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;.2;1" dur="1.6s" repeatCount="indefinite"/>';
  nodesGroup.append(pulse);

  const nodeEls = {};
  for (const a of AP) {
    const g = svgEl("g", { class: "node", "data-ap": a.c });
    const hit = svgEl("circle", { cx: a.x, cy: a.y, r: 46, fill: "transparent" });
    const ring = svgEl("circle", {
      cx: a.x,
      cy: a.y,
      r: 28,
      fill: "none",
      stroke: "#eef3f9",
      "stroke-width": "2.5",
      "stroke-dasharray": "4 4",
      visibility: "hidden",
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
    }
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
    const isDest = code === s.d;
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
    const destAp = G[s.d];
    if (destAp) {
      pulse.setAttribute("cx", String(destAp.x));
      pulse.setAttribute("cy", String(destAp.y));
      pulse.setAttribute("visibility", "visible");
    }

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
      const isDest = a.c === s.d;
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
      g.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${hd.toFixed(1)}) scale(.6)`);
      const isFocus = i === focusHouseId;
      g.style.filter = isFocus ? "drop-shadow(0 0 6px #fff) drop-shadow(0 0 14px #fff)" : "";
      g.setAttribute("opacity", isFocus ? "1" : ".85");
    }
  }

  function setStarted() {}

  return { syncStaticState, syncPlanes, setStarted };
}

const hostMap =
  role === "host"
    ? createMapRenderer($("#map"), {
        interactiveTip: true,
        onPlaneClick: (id) => {
          app.sel = id;
          renderHost();
        },
        onAirportClick: (code) => {
          const h = app.state?.h[app.sel];
          if (!h || h.fly || !nb(h.at).includes(code)) return;
          if (h.fuel < cost(h.at, code)) {
            showToast(`Not enough fuel (need ${cost(h.at, code)})`);
            return;
          }
          send({ type: "fly", house: app.sel, to: code });
        },
      })
    : null;

const teamMap =
  role === "team"
    ? createMapRenderer($("#tmapsvg"), {
        interactiveTip: false,
        onAirportClick: (code) => {
          if (app.myHouse === null || !app.state) return;
          const h = app.state.h[app.myHouse];
          if (!h || h.fly || !nb(h.at).includes(code)) return;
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

function renderHost() {
  const s = app.state;
  const started = Boolean(s?.started);
  document.body.classList.toggle("lobby", !started);
  document.body.classList.toggle("live-map", started);
  if (s) {
    if (prevStarted === false && started) playLaunchSequence();
    prevStarted = started;
  }
  renderCountdown();
  if (!s || !started) {
    $("#ov").hidden = true;
    renderHostSkillEvent(s);
    return;
  }
  const left = getTimerLeft(s);
  const sessMeta = getSessionMeta(s.sid);
  const sb = $("#sess-badge");
  if (sb) {
    sb.hidden = false;
    sb.className = `badge ${sessMeta.isDemo ? "warn" : "live"}`;
    sb.textContent = sessMeta.label;
  }

  $("#dest").textContent = s.d;
  $("#destn").textContent = G[s.d]?.n || "";
  $("#tl").textContent = fmtTime(left);
  $("#timer-lbl").textContent = s.paused ? "PAUSED" : "New destination in";
  $("#timer").classList.toggle("hot", !s.paused && left < 30);

  hostMap.syncStaticState(s, app.sel);
  hostMap.syncPlanes(s, app.sel, s.paused ? s.t0 + (s.dur - s.tl) * 1000 : serverNow());

  $("#lb").innerHTML = `<table class="sb"><tr><th>House</th><th>Money</th><th>Pax</th><th>Fuel</th><th>Biz</th></tr>${[...s.h]
    .sort((a, b) => b.money - a.money)
    .map(
      (x) =>
        `<tr class="${x.id === app.sel ? "sel-row" : ""}" data-a="sel" data-v="${x.id}" style="cursor:pointer">
          <td><span class="hbadge" style="background:${x.col}">${x.id + 1}</span>${esc(x.name)}</td>
          <td class="m">$${x.money}</td>
          <td><b>${x.pax}/${x.maxPax ?? MAX_PAX}</b></td>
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
  if (!s || s.c || !ev || !def) {
    el.hidden = true;
    el.dataset.k = "";
    return;
  }
  const key = `${ev.skill}:${ev.text}`;
  el.hidden = false;
  if (el.dataset.k !== key) {
    el.dataset.k = key;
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

function renderHostOverlay(s) {
  const ov = $("#ov");
  const c = s.c;
  if (!c) {
    ov.hidden = true;
    ov.dataset.k = "";
    return;
  }
  ov.hidden = false;
  if (ov.dataset.k !== c.k) {
    ov.dataset.k = c.k;
    ov.innerHTML = `<h2>Planes clash at ${esc(G[c.at].n)}!</h2>
      <div class="sub">Tap your plane as fast as you can to win the passengers</div>
      <div class="tm" id="ovt"></div>
      <div class="arena">${c.i
        .map((id, j) => {
          const x = s.h[id];
          return `${j === 1 ? '<div class="boom">CLASH!</div>' : ""}<button class="pl ${
            j % 2 ? "r" : ""
          }" style="--c:${x.col}" data-a="tap" data-v="${id}"><div class="pw"><svg viewBox="-60 -42 120 84"><path d="${PLANE_PATH}" fill="${
            x.col
          }" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg></div><b id="ovc${id}">0</b><span>${esc(
            x.name
          )}</span></button>`;
        })
        .join("")}</div>
      <div id="ovp"></div>`;
  }
  const rem = s.paused ? Math.ceil(c.t / 1000) : Math.max(0, Math.ceil((c.end - serverNow()) / 1000));
  const ovt = $("#ovt");
  if (ovt) ovt.textContent = String(rem);
  for (const id of c.i) {
    const el = $(`#ovc${id}`);
    if (el) el.textContent = String(c.taps[id] ?? 0);
  }
  const ovp = $("#ovp");
  if (ovp) ovp.textContent = `${s.p[c.at] ?? 0} passengers up for grabs`;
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

  const c = s.c;

  // Full-screen interactive clash tapper
  if (c && c.i.includes(app.myHouse)) {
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
  teamMap.syncStaticState(s, app.myHouse);
  teamMap.syncPlanes(s, app.myHouse, s.paused ? s.t0 + (s.dur - s.tl) * 1000 : serverNow());

  if (!app.teamSc && mw.clientWidth) {
    app.teamSc = true;
    const p = G[H.at];
    const svgW = $("#tmapsvg").clientWidth || 1000;
    mw.scrollLeft = ((52 + p.x * 0.9) * svgW) / 1400 - mw.clientWidth / 2;
    mw.scrollTop = ((34.5 + p.y * 0.9) * svgW) / 1400 - mw.clientHeight / 2;
  }

  const coParked = !H.fly && H.at !== s.d && s.h.some((x) => x.id !== H.id && !x.fly && x.at === H.at);

  // Only rebuild #tbody HTML when structural state changes (not just 1s timer ticks), keeping taps responsive.
  const structKey = JSON.stringify({
    h: app.myHouse,
    sid: s.sid,
    started: s.started,
    d: s.d,
    paused: s.paused,
    conn: app.conn,
    err: app.teamErr,
    H,
    coParked,
    wait: s.p[H.at],
    ranks: s.h.map((x) => [x.id, x.money]),
    lg: s.lg,
  });

  if (structKey !== app.lastTeamKey) {
    app.lastTeamKey = structKey;
    const flActive = Boolean(H.fly);
    const rank = [...s.h].sort((a, b) => b.money - a.money);

    const badgeClass = s.paused ? "warn" : app.conn === "open" ? "live" : "off";
    const badgeText = s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting...";

    const mySkills = Array.isArray(H.skills) ? H.skills : [];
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
                if (skId === "warp" && (H.fly || H.at === s.d)) {
                  disabled = true;
                  note = H.at === s.d ? "Already at Target Landmark" : "Wait for landing first";
                } else if (skId === "hijack" && !coParked) {
                  disabled = true;
                  note = "Requires sharing a non-target airport with another plane (or during Clash)";
                }
                return `<div class="tskill-item">
                  <div class="sk-info">
                    <div class="sk-name">${def.icon} ${esc(def.name)}</div>
                    <div class="sk-desc">${esc(note)}</div>
                  </div>
                  <button class="btn amb" data-t="use-skill" data-v="${skId}" ${disabled ? "disabled" : ""}>Use</button>
                </div>`;
              })
              .join("")}
          </div>`
        : "";

    el.innerHTML = `<div class="tw">
      <div class="thd" style="background:${H.col}">
        <b>${esc(H.name)}</b>
        <span class="badge ${badgeClass}">${badgeText}</span>
        <button class="btn ghost" data-t="chg">Change</button>
      </div>
      <div class="tdest">
        <span>Fly to</span> <b>${esc(G[s.d].n)}</b>
        <span class="tm-r" id="t-tl">${fmtTime(getTimerLeft(s))}</span>
      </div>
      <div class="tgrid">
        <div><small>Money</small><b>&#3647;${H.money}</b></div>
        <div><small>Passenger</small><b>${H.pax} <span class="cap">/ ${H.maxPax ?? MAX_PAX}</span></b>${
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
                  const isDest = code === s.d;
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
    el.innerHTML = `<div class="tw"><h2>Which table are you?</h2><div class="pick">${Object.entries(ROLES)
      .map(([k, r]) => `<button class="btn amb" data-s="role" data-v="${k}">${esc(r.n)}</button>`)
      .join("")}</div></div>`;
    return;
  }
  if (!s) {
    el.innerHTML = `<div class="tw"><h2>Connecting to Control Tower...</h2></div>`;
    return;
  }
  const R0 = ROLES[app.staffRole];
  const isTicketControl = app.staffRole === "tk";
  const isFuelGame = app.staffRole === "fuel";
  if (
    ["ev-text", "ev-skill", "s-dur", "spawn-rate", "spawn-wait"].includes(document.activeElement?.id) ||
    document.activeElement?.id?.startsWith("biz-") ||
    document.activeElement?.id?.startsWith("cap-")
  ) {
    return;
  }
  const sessMeta = getSessionMeta(s.sid);
  const selHouse = s.h[app.sel];
  const skHouse = s.h[app.skillHouse] || s.h[0];
  const key = JSON.stringify({
    r: app.staffRole,
    sid: s.sid,
    m: app.staffMsg,
    c: app.conn,
    started: s.started,
    cd: Boolean(s.countdownEnd),
    ctrlOpen: isTicketControl ? app.staffCtrlOpen : false,
    skillsOpen: sessMeta.hasSkills ? app.staffSkillsOpen : false,
    skH: app.skillHouse,
    ev: s.ev,
    fg: isFuelGame ? app.fuelGame : null,
    h: s.h,
    sel: isTicketControl ? app.sel : 0,
    d: isTicketControl ? s.d : "",
    dur: isTicketControl ? s.dur : 0,
    rateScale: isTicketControl ? s.rateScale : 1,
    maxWait: isTicketControl ? s.maxWait : 0,
    paused: s.paused,
    wait: isTicketControl ? s.p[selHouse.at] : 0,
  });
  if (key === app.lastStaffKey) return;
  app.lastStaffKey = key;

  const badgeClass = !s.started || s.paused ? "warn" : app.conn === "open" ? "live" : "off";
  const badgeText = !s.started ? "Waiting" : s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting";

  let startBanner = "";
  let skillsHtml = "";
  let controlHtml = "";

  if (sessMeta.hasSkills && app.staffSkillsOpen) {
    const curSk = Array.isArray(skHouse.skills) ? skHouse.skills : [];
    skillsHtml = `<div class="staff-ctrl staff-skills-panel">
      <h3>✨ Session 3–4 Special Skill Event (Main Dashboard)</h3>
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
      <div class="rew" style="margin-bottom:10px">
        <button class="btn amb" data-s="ev-show">✨ Broadcast Gold Event</button>
        <button class="btn ghost" data-s="ev-clear" ${!s.ev ? "disabled" : ""}>Close Event</button>
      </div>
      ${
        s.ev && SKILLS[s.ev.skill]
          ? `<div class="staff-head-meta" style="border-color:rgba(255,184,28,.55);margin-bottom:14px">
              <span>🟢 Live on Host: <b>${SKILLS[s.ev.skill].icon} ${esc(SKILLS[s.ev.skill].name)}</b> — ${esc(s.ev.text)}</span>
            </div>`
          : ""
      }

      <h3>🎯 Grant Skill to House (#play)</h3>
      <div class="tabs">${s.h
        .map(
          (x) =>
            `<button class="tab ${x.id === app.skillHouse ? "on" : ""}" style="color:${x.col}" data-s="sk-house" data-v="${
              x.id
            }">${esc(x.name)}${x.skills?.length ? ` (${x.skills.length})` : ""}</button>`
        )
        .join("")}</div>
      <p class="mute" style="margin:8px 0;font-size:13px">${esc(skHouse.name)} active skills: ${
        curSk.length
          ? curSk.map((id) => `<span class="sk-chip">${SKILLS[id]?.icon || ""} ${esc(SKILLS[id]?.name || id)}</span>`).join("")
          : "None (hidden on #play)"
      }</p>
      <div class="rew">
        ${Object.values(SKILLS)
          .map(
            (sk) =>
              `<button class="btn amb" data-s="grant-skill" data-v="${sk.id}" ${
                curSk.includes(sk.id) ? "disabled" : ""
              }>${sk.icon} + ${esc(sk.name)}</button>`
          )
          .join("")}
      </div>
    </div>`;
  }

  if (isTicketControl) {
    if (!s.started) {
      startBanner = `<div class="staff-head-meta">
        <span>${s.countdownEnd ? "Starting countdown..." : "Game is waiting on blank map"}</span>
        <button class="btn amb" data-s="start" ${s.countdownEnd ? "disabled" : ""}>${
          s.countdownEnd ? "Starting..." : "Start game"
        }</button>
      </div>`;
    }
    if (app.staffCtrlOpen) {
      controlHtml = `<div class="staff-ctrl">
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
          <span>Fly to <b>${esc(G[s.d]?.n || s.d)}</b> (${s.d})</span>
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
          <button class="btn ghost" data-s="save-cp">Save Checkpoint</button>
          <button class="btn danger" data-s="reset">${sessMeta.isDemo ? "Reset Demo" : "Reset (2-Step)"}</button>
          <button class="btn ghost" data-s="copy-play">Copy #play link</button>
          <button class="btn ghost" data-s="copy-staff">Copy #staff link</button>
        </div>

        <h3>Spawn Settings (Airports)</h3>
        <div class="spawn-row">
          <span>Rate:</span>
          ${[0.5, 1, 2, 3]
            .map(
              (r) =>
                `<button class="btn ${(s.rateScale ?? 1) === r ? "on" : "ghost"}" data-s="set-rate" data-v="${r}">${r}x</button>`
            )
            .join("")}
          <input id="spawn-rate" type="number" step="0.5" min="0.1" max="20" value="${s.rateScale ?? 1}">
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
                <button class="btn ghost" data-s="biz-step" data-h="${x.id}" data-v="-1">-</button>
                <input id="biz-${x.id}" type="number" min="0" max="200" value="${x.biz || 0}" data-h="${x.id}">
                <button class="btn amb" data-s="biz-step" data-h="${x.id}" data-v="1">+</button>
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
            <div><small>Passengers</small><b>${selHouse.pax}/${selHouse.maxPax ?? MAX_PAX}</b></div>
            <div><small>Business Class</small><b>${selHouse.biz || 0} ($${BIZ})</b></div>
            <div><small>Fuel</small><b>${selHouse.fuel}</b><div class="bar"><i style="width:${selHouse.fuel}%;background:${
              selHouse.fuel < 25 ? "#ff6b5e" : "#46d9a0"
            }"></i></div></div>
            <div><small>Tickets</small><b>${selHouse.tk}</b></div>
          </div>
          <div class="perf"></div>
          <div class="ft">
            <button class="btn amb" data-s="board" ${
              !s.started || selHouse.fly || selHouse.picked || selHouse.at === s.d || selHouse.pax >= (selHouse.maxPax ?? MAX_PAX)
                ? "disabled"
                : ""
            }>Board (${s.p[selHouse.at] ?? 0})</button>
            <button class="btn ghost" data-s="off" ${!s.started || selHouse.fly || !selHouse.pax ? "disabled" : ""}>Let off</button>
          </div>
        </div>

        <h3>Manual rewards (${esc(selHouse.name)})</h3>
        <div class="rew">
          <button class="btn amb" data-s="rew" data-v="tk" data-n="1" ${selHouse.tk >= MAX_TK ? "disabled" : ""}>+1 ticket</button>
          <button class="btn amb" data-s="rew" data-v="fuel" data-n="20">+20 fuel</button>
          <button class="btn amb" data-s="rew" data-v="cap" data-n="1">+1 max pax</button>
        </div>
      </div>`;
    }
  }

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
      <h3>10-Second Blind Timer (&le; 10.00s = up to +20 fuel, &gt; 10.00s = 0)</h3>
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

  el.innerHTML = `<div class="tw">
    <div class="thd" style="background:#ffb81c;color:#0b1b33;text-shadow:none">
      <b>${esc(R0.n)}</b>
      <span class="badge ${sessMeta.isDemo ? "warn" : "live"}">${esc(sessMeta.label)}</span>
      <span class="badge ${badgeClass}">${badgeText}</span>
      <div class="rew">
        ${
          sessMeta.hasSkills
            ? `<button class="btn" data-s="skills-btn">${app.staffSkillsOpen ? "Hide Skills" : "✨ Skills"}</button>`
            : ""
        }
        ${
          isTicketControl
            ? `<button class="btn" data-s="ctrl">${app.staffCtrlOpen ? "Hide Control" : "⚙ Control"}</button>`
            : ""
        }
        <button class="btn ghost" data-s="chg">Change table</button>
      </div>
    </div>
    <p class="tloc">${
      isTicketControl
        ? `Destination: <b style="color:var(--amber)">${esc(G[s.d]?.n || s.d)} (${s.d})</b> · <b id="s-tl">${fmtTime(
            getTimerLeft(s)
          )}</b>`
        : `Tap an amount to give that house ${esc(R0.lab)}.`
    }${app.staffMsg ? ` <span style="color:var(--ok)">${esc(app.staffMsg)}</span>` : ""}</p>
    ${startBanner}
    ${skillsHtml}
    ${controlHtml}
    ${fuelGameHtml}
    <div class="sgrid">${s.h
      .map((x) => {
        const hMax = x.maxPax ?? MAX_PAX;
        return `<div class="scard">
          <div class="sh" style="background:${x.col}"><span style="display:flex;align-items:center"><span class="hbadge" style="background:rgba(0,0,0,.28)">${
            x.id + 1
          }</span>${esc(x.name)}</span><span style="font-size:13px">${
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

function render() {
  if (role === "host") renderHost();
  else if (role === "team") renderTeam();
  else renderStaff();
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
    app.lastTeamKey = "";
    renderTeam();
  } else if (a === "fly") {
    if (app.myHouse === null) return;
    app.teamErr = "";
    send({ type: "fly", house: app.myHouse, to: v });
  } else if (a === "tap") {
    if (app.myHouse === null) return;
    app.localTaps++;
    const b = $("#tcnt");
    if (b) b.textContent = String(app.localTaps);
    send({ type: "tap", house: app.myHouse });
  } else if (a === "use-skill") {
    if (app.myHouse === null) return;
    app.teamErr = "";
    send({ type: "useSkill", house: app.myHouse, skill: v });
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
    renderFuelOverlay();
    renderStaff();
  } else if (a === "give") {
    send({ type: "grant", house: Number(v), kind: app.staffRole, amount: Number(n) });
  } else if (a === "ctrl") {
    app.staffCtrlOpen = !app.staffCtrlOpen;
    renderStaff();
  } else if (a === "skills-btn") {
    app.staffSkillsOpen = !app.staffSkillsOpen;
    renderStaff();
  } else if (a === "sk-house") {
    app.skillHouse = Number(v);
    renderStaff();
  } else if (a === "grant-skill") {
    send({ type: "grantSkill", house: app.skillHouse, skill: v });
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
  } else if (a === "switch-sess") {
    send({ type: "switchSession", sessionId: v });
  } else if (a === "save-cp") {
    send({ type: "saveCheckpoint" });
  } else if (a === "sel") {
    app.sel = Number(v);
    renderStaff();
  } else if (a === "rew") {
    send({ type: "grant", house: app.sel, kind: v, amount: Number(n) });
  } else if (a === "board" || a === "off") {
    send({ type: a, house: app.sel });
  } else if (a === "fly") {
    const hId = t.dataset.h !== undefined ? Number(t.dataset.h) : app.sel;
    send({ type: "fly", house: hId, to: v });
  } else if (a === "set-rate") {
    send({ type: "setSpawn", rateScale: Number(v) });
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
  } else if (a === "copy-play" || a === "copy-staff") {
    const hash = a === "copy-play" ? "#play" : "#staff";
    const link = `${location.origin}${location.pathname}${location.search}${hash}`;
    navigator.clipboard?.writeText(link).then(() => showToast(`Copied ${hash} link`));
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
});

document.addEventListener("change", (e) => {
  if (e.target?.id === "s-dur") {
    const dur = Math.max(30, Math.min(3600, Number(e.target.value) || 300));
    send({ type: "setDur", dur });
  } else if (e.target?.id === "ev-skill") {
    app.skillEvSelect = e.target.value;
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
  if (!s.started || s.paused) return;
  const left = getTimerLeft(s);
  if (role === "host") {
    const tl = $("#tl");
    if (tl) tl.textContent = fmtTime(left);
    $("#timer")?.classList.toggle("hot", left < 30);
    if (s.c) {
      const ovt = $("#ovt");
      if (ovt) ovt.textContent = String(Math.max(0, Math.ceil((s.c.end - serverNow()) / 1000)));
    }
  } else if (role === "team") {
    const tl = $("#t-tl");
    if (tl) tl.textContent = fmtTime(left);
    if (s.c) {
      const tm = $("#t-clash-tm");
      if (tm) tm.textContent = String(Math.max(0, Math.ceil((s.c.end - serverNow()) / 1000)));
    }
  } else if (role === "staff") {
    const stl = $("#s-tl");
    if (stl) stl.textContent = fmtTime(left);
  }
}, 100);

async function ensurePin() {
  if (role === "team") return "";
  const key = `skpin_${role}`;
  let pin = sessionStorage.getItem(key) || "";
  const res = await fetch(`/api/auth?role=${role}&pin=${encodeURIComponent(pin)}`);
  if (res.ok) return pin;

  return new Promise((resolve) => {
    const modal = $("#pin-modal");
    const form = $("#pin-form");
    const input = $("#pin-input");
    const err = $("#pin-err");
    $("#pin-title").textContent = role === "host" ? "Host Control PIN" : "Staff Table PIN";
    modal.hidden = false;
    input.focus();

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const candidate = input.value.trim();
      const check = await fetch(`/api/auth?role=${role}&pin=${encodeURIComponent(candidate)}`);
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
  const wsUrl = `${proto}//${location.host}/ws?room=${encodeURIComponent(room)}&role=${role}&pin=${encodeURIComponent(pin)}`;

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
      } else {
        showToast(msg.msg);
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

if (role === "host") {
  const armBtn = $("#snd-arm");
  const tryUnlock = async () => {
    const ok = await unlockAudio();
    if (armBtn) armBtn.hidden = ok;
  };
  unlockAudio().then((ok) => {
    if (armBtn) armBtn.hidden = ok;
  });
  addEventListener("pointerdown", tryUnlock, { passive: true });
  addEventListener("keydown", tryUnlock, { passive: true });
}

render();
connect();
