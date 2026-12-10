import { AP, BIZ, COL, E, G, ROLES, bez, calcFuelFromTimer, cost, ctrl, fl, nb } from "./shared.js";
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
  staffMsg: "",
  fuelGame: { house: 0, running: false, t0: 0, last: null },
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
  const savedR = localStorage.getItem("skr");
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
  const stage = svgEl("g", { transform: "translate(52 34.5) scale(0.9)" });
  const edgesGroup = svgEl("g", { class: "map-live" });
  const landmarksGroup = svgEl("g", { class: "map-landmarks" });
  const nodesGroup = svgEl("g");
  const planesGroup = svgEl("g", { class: "map-live" });

  stage.append(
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
    const c = ctrl(a, b);
    const pa = G[a];
    const pb = G[b];
    const line = svgEl("path", {
      d: `M${pa.x} ${pa.y}Q${c.x} ${c.y} ${pb.x} ${pb.y}`,
      fill: "none",
      stroke: "#7fa6dc",
      "stroke-width": "2",
      "stroke-dasharray": "7 7",
      opacity: ".7",
      class: "edge-line",
    });

    // Pick curve position furthest from airport circles/labels and other cost pills.
    let m = bez(a, b, 0.5);
    let bestScore = -Infinity;
    for (const t of [0.5, 0.4, 0.6, 0.32, 0.68, 0.24, 0.76]) {
      const cand = bez(a, b, t);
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
    const can = !sel.fly && sel.prev !== code && nb(sel.at).includes(code);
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
    const go = active && !active.fly ? nb(active.at).filter((c) => c !== active.prev) : [];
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
          if (!h || h.fly || h.prev === code || !nb(h.at).includes(code)) return;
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
          if (!h || h.fly || h.prev === code || !nb(h.at).includes(code)) return;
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
    return;
  }
  const left = getTimerLeft(s);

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
          <td><span class="dot" style="background:${x.col}"></span>${esc(x.name)}</td>
          <td class="m">$${x.money}</td>
          <td><b>${x.pax}</b></td>
          <td><div class="fb"><i style="width:${Math.min(100, x.fuel)}%;background:${
            x.fuel < 25 ? "#ff6b5e" : "#46d9a0"
          }"></i></div>${x.fuel}</td>
          <td>${x.biz}</td>
        </tr>`
    )
    .join("")}</table>`;

  $("#hlog").innerHTML = s.lg.map((l) => `<div>${esc(l)}</div>`).join("");

  renderHostOverlay(s);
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
      (c, i) => `<button class="btn" style="background:${c};color:#0b1b33" data-t="pick" data-v="${i}">House ${i + 1}</button>`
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
    if (app.localClashKey !== c.k) {
      app.localClashKey = c.k;
      app.localTaps = c.taps[app.myHouse] ?? 0;
      el.innerHTML = `<div class="tclash" style="--c:${H.col}">
        <h2>Clash at ${esc(G[c.at].n)}!</h2>
        <div>Tap your plane as fast as you can</div>
        <div class="tm" id="t-clash-tm"></div>
        <button class="tapb" data-t="tap">
          <svg viewBox="-60 -42 120 84"><path d="${PLANE_PATH}" fill="${H.col}" stroke="#06152e" stroke-width="3" stroke-linejoin="round"/></svg>
          <b id="tcnt">${app.localTaps}</b>
        </button>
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
    app.lastTeamKey = "clash:" + c.k;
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

  // Only rebuild #tbody HTML when structural state changes (not just 1s timer ticks), keeping taps responsive.
  const structKey = JSON.stringify({
    h: app.myHouse,
    started: s.started,
    d: s.d,
    paused: s.paused,
    conn: app.conn,
    err: app.teamErr,
    H,
    wait: s.p[H.at],
    ranks: s.h.map((x) => [x.id, x.money]),
    lg: s.lg,
  });

  if (structKey !== app.lastTeamKey) {
    app.lastTeamKey = structKey;
    const flActive = Boolean(H.fly);
    const rank = [...s.h].sort((a, b) => b.money - a.money);
    const routes = flActive
      ? `<div class="tloc">In the air to ${esc(G[H.fly.to].n)}...</div>`
      : nb(H.at)
          .filter((code) => code !== H.prev)
          .map((code) => {
            const disabled = s.paused || H.tk < 1 || H.fuel < 1;
            const isDest = code === s.d;
            return `<button class="btn ${isDest ? "dest-btn" : ""}" data-t="fly" data-v="${code}" ${
              disabled ? "disabled" : ""
            }>${esc(G[code].n)}${isDest ? " (destination)" : ""} <span>fuel ${cost(H.at, code)}</span></button>`;
          })
          .join("");

    const badgeClass = s.paused ? "warn" : app.conn === "open" ? "live" : "off";
    const badgeText = s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting...";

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
        <div><small>Money</small><b>$${H.money}</b></div>
        <div><small>Passengers</small><b>${H.pax}</b><small>${H.biz} business</small></div>
        <div><small>Fuel</small><b>${H.fuel}</b></div>
        <div><small>Tickets</small><b>${H.tk}</b></div>
      </div>
      <div class="tloc">${
        flActive
          ? `Flying to ${esc(G[H.fly.to].n)}`
          : `At ${esc(G[H.at].n)} (${s.p[H.at] ?? 0} waiting)`
      }</div>
      <h3>Fly to (tap button or map)</h3>
      <div class="troutes">${routes}</div>
      ${app.teamErr ? `<p class="terr">${esc(app.teamErr)}</p>` : ""}
      <h3>Leaderboard</h3>
      ${rank
        .map(
          (x, k) =>
            `<div class="row"><span class="dot" style="background:${x.col}"></span><span class="n">${
              k + 1
            }. ${esc(x.name)}${x.id === app.myHouse ? " (you)" : ""}</span><span class="m">$${x.money}</span></div>`
        )
        .join("")}
      <h3>Log</h3>
      <div class="log">${s.lg.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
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
  if (isFuelGame && app.fuelGame.running) return;
  const selHouse = s.h[app.sel];
  const key = JSON.stringify({
    r: app.staffRole,
    m: app.staffMsg,
    c: app.conn,
    started: s.started,
    cd: Boolean(s.countdownEnd),
    ctrlOpen: isTicketControl ? app.staffCtrlOpen : false,
    fg: isFuelGame ? app.fuelGame : null,
    h: s.h,
    sel: isTicketControl ? app.sel : 0,
    d: isTicketControl ? s.d : "",
    dur: isTicketControl ? s.dur : 0,
    paused: s.paused,
    wait: isTicketControl ? s.p[selHouse.at] : 0,
  });
  if (key === app.lastStaffKey) return;
  app.lastStaffKey = key;

  const badgeClass = !s.started || s.paused ? "warn" : app.conn === "open" ? "live" : "off";
  const badgeText = !s.started ? "Waiting" : s.paused ? "PAUSED" : app.conn === "open" ? "Live" : "Reconnecting";

  let startBanner = "";
  let controlHtml = "";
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
          <button class="btn danger" data-s="reset">Reset game</button>
          <button class="btn ghost" data-s="copy-play">Copy #play link</button>
          <button class="btn ghost" data-s="copy-staff">Copy #staff link</button>
        </div>

        <h3>Control house</h3>
        <div class="tabs">${s.h
          .map(
            (x) =>
              `<button class="tab ${x.id === app.sel ? "on" : ""}" style="color:${x.col}" data-s="sel" data-v="${x.id}">${esc(x.name)}</button>`
          )
          .join("")}</div>
        <div class="pass" style="margin-top:10px">
          <div class="hd" style="background:${selHouse.col}"><span>${esc(selHouse.name)}</span><span>${
            selHouse.fly ? `${selHouse.fly.from} ✈ ${selHouse.fly.to}` : `Gate ${selHouse.at}`
          }</span></div>
          <div class="bd">
            <div><small>Passengers</small><b>${selHouse.pax}</b></div>
            <div><small>Business seats</small><b>${selHouse.biz} ($${BIZ})</b></div>
            <div><small>Fuel</small><b>${selHouse.fuel}</b><div class="bar"><i style="width:${selHouse.fuel}%;background:${
              selHouse.fuel < 25 ? "#ff6b5e" : "#46d9a0"
            }"></i></div></div>
            <div><small>Tickets</small><b>${selHouse.tk}</b></div>
          </div>
          <div class="perf"></div>
          <div class="ft">
            <button class="btn amb" data-s="board" ${
              !s.started || selHouse.fly || selHouse.picked || selHouse.at === s.d ? "disabled" : ""
            }>Board (${s.p[selHouse.at] ?? 0})</button>
            <button class="btn ghost" data-s="off" ${!s.started || selHouse.fly || !selHouse.pax ? "disabled" : ""}>Let off</button>
          </div>
        </div>

        <h3>Manual rewards (${esc(selHouse.name)})</h3>
        <div class="rew">
          <button class="btn amb" data-s="rew" data-v="tk" data-n="1">+1 ticket</button>
          <button class="btn amb" data-s="rew" data-v="fuel" data-n="20">+20 fuel</button>
          <button class="btn amb" data-s="rew" data-v="biz" data-n="1">+1 business seat</button>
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
      <h3>10-Second Blind Timer (Target: 10.00s = +20 fuel)</h3>
      <div class="tabs">${s.h
        .map(
          (x) =>
            `<button class="tab ${x.id === fg.house ? "on" : ""}" style="color:${x.col}" data-s="fhouse" data-v="${
              x.id
            }" ${fg.running ? "disabled" : ""}>${esc(x.name)}</button>`
        )
        .join("")}</div>
      ${
        fg.running
          ? `<div class="fuel-blind">⏱️ RUNNING (HIDDEN) — ${esc(fHouse.name)}</div>
             <button class="btn danger fuel-stop" data-s="fstop">STOP!</button>`
          : `${lastHtml}<button class="btn amb fuel-stop" data-s="fstart">Start 10s Timer (${esc(fHouse.name)})</button>`
      }
    </div>`;
  }

  el.innerHTML = `<div class="tw">
    <div class="thd" style="background:#ffb81c">
      <b>${esc(R0.n)}</b>
      <span class="badge ${badgeClass}">${badgeText}</span>
      <div class="rew">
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
    ${controlHtml}
    ${fuelGameHtml}
    <div class="sgrid">${s.h
      .map((x) => {
        const flyHtml = isTicketControl
          ? `<div class="sfly">${
              x.fly
                ? `<small>In flight: ${x.fly.from} ✈ ${x.fly.to}</small>`
                : `<small>Fly from ${x.at}:</small><div class="sfly-btns">${nb(x.at)
                    .filter((code) => code !== x.prev)
                    .map((code) => {
                      const isDest = code === s.d;
                      const dis = !s.started || s.paused || x.tk < 1 || x.fuel < 1;
                      return `<button class="btn ${isDest ? "dest-btn" : ""}" data-s="fly" data-h="${x.id}" data-v="${code}" ${
                        dis ? "disabled" : ""
                      }>${isDest ? "★ " : ""}${code} (${cost(x.at, code)})</button>`;
                    })
                    .join("")}</div>`
            }</div>`
          : "";
        return `<div class="scard">
          <div class="sh" style="background:${x.col}"><span>${esc(x.name)}</span><span style="font-size:13px">${
            x.fly ? `✈ ${x.fly.to}` : `At ${x.at}`
          } · Pax ${x.pax}</span></div>
          <div class="ss"><span>$${x.money}</span><span>Fuel ${x.fuel}</span><span>Tickets ${x.tk}</span><span>Business ${x.biz}</span></div>
          <div class="sb2">${R0.amts
            .map((n) => `<button class="btn amb" data-s="give" data-v="${x.id}" data-n="${n}">+${n}</button>`)
            .join("")}</div>
          ${flyHtml}
        </div>`;
      })
      .join("")}</div>
  </div>`;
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
    app.teamErr = "";
    send({ type: "fly", house: app.myHouse, to: v });
  } else if (a === "tap") {
    if (app.myHouse === null) return;
    app.localTaps++;
    const b = $("#tcnt");
    if (b) b.textContent = String(app.localTaps);
    send({ type: "tap", house: app.myHouse });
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
    renderStaff();
  } else if (a === "give") {
    send({ type: "grant", house: Number(v), kind: app.staffRole, amount: Number(n) });
  } else if (a === "ctrl") {
    app.staffCtrlOpen = !app.staffCtrlOpen;
    renderStaff();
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
  } else if (a === "newm") {
    send({ type: "newMission" });
  } else if (a === "start") {
    send({ type: "start" });
  } else if (a === "pause") {
    send({ type: app.state?.paused ? "resume" : "pause" });
  } else if (a === "reset") {
    if (confirm("Reset the entire game?")) send({ type: "reset" });
  } else if (a === "fhouse") {
    app.fuelGame.house = Number(v);
    app.fuelGame.last = null;
    renderStaff();
  } else if (a === "fstart") {
    app.fuelGame.running = true;
    app.fuelGame.t0 = performance.now();
    app.fuelGame.last = null;
    renderStaff();
  } else if (a === "fstop") {
    if (!app.fuelGame.running) return;
    const sec = (performance.now() - app.fuelGame.t0) / 1000;
    const fuel = calcFuelFromTimer(sec);
    const house = app.fuelGame.house;
    app.fuelGame.running = false;
    app.fuelGame.last = { house, sec, fuel };
    if (fuel > 0) send({ type: "grant", house, kind: "fuel", amount: fuel });
    else app.staffMsg = `Stopped at ${sec.toFixed(2)}s (+0 fuel)`;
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
  const btn = document.querySelector(`[data-s="${app.fuelGame.running ? "fstop" : "fstart"}"]`);
  if (btn) btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
});

document.addEventListener("change", (e) => {
  if (e.target?.id === "s-dur") {
    const dur = Math.max(30, Math.min(3600, Number(e.target.value) || 300));
    send({ type: "setDur", dur });
  }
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
      if (role === "staff") {
        app.staffMsg = msg.msg;
        renderStaff();
      } else {
        showToast(msg.msg);
      }
    } else if (msg.type === "err") {
      if (role === "team") {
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
