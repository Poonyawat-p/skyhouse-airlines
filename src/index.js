import { DurableObject } from "cloudflare:workers";
import { SESSIONS, SESSION_MAP, getSessionMeta } from "../public/shared.js";
import {
  advanceGame,
  applyAction,
  createInitialState,
  extractCarryHouses,
  nextEventAt,
  normalizeState,
  packState,
} from "./game.js";

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a ?? ""))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b ?? ""))),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

async function checkRolePin(role, pin, env) {
  const expected = role === "host" ? env.HOST_PIN : role === "staff" ? env.STAFF_PIN : "";
  if (!expected) return true;
  if (!pin) return false;
  return safeEqual(pin, expected);
}

async function checkResetPin(pin, env) {
  const staffPin = String(env.STAFF_PIN || "");
  const hostPin = String(env.HOST_PIN || "");
  if (!staffPin && !hostPin) {
    return { ok: false, error: "Reset password not configured (set STAFF_PIN or HOST_PIN)" };
  }
  if (!pin) return { ok: false, error: "Password required to reset real sessions" };
  if (staffPin && (await safeEqual(pin, staffPin))) return { ok: true };
  if (hostPin && (await safeEqual(pin, hostPin))) return { ok: true };
  return { ok: false, error: "Wrong password. Reset denied." };
}

function sanitizeRoom(raw) {
  return /^[a-zA-Z0-9_-]{1,32}$/.test(raw || "") ? raw : "main";
}

function sanitizeRole(raw) {
  return raw === "host" || raw === "staff" ? raw : "team";
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.state = null;
    this.checkpoints = [];
    this.lastD1Sync = 0;
    this.lastTapBroadcast = 0;
    this.tapFlushTimer = null;
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      const rows = this.ctx.storage.sql.exec("SELECT json FROM room_state WHERE id = 1").toArray();
      if (rows.length > 0) {
        this.state = normalizeState(JSON.parse(rows[0].json));
        if (this.state.started === undefined) this.state.started = false;
      } else {
        const now = Date.now();
        let loaded = null;
        if (this.env.DB) {
          try {
            const activeRow = await this.env.DB.prepare(
              "SELECT state_json FROM sessions WHERE is_active = 1 LIMIT 1"
            ).first();
            if (activeRow?.state_json) {
              loaded = normalizeState(JSON.parse(activeRow.state_json));
            }
          } catch {
            // Fall back to fresh initial state if D1 has not been seeded yet
          }
        }
        this.state = loaded || createInitialState(now, Math.random, { sessionId: "demo" });
        this.saveState(now);
        await this.syncSessionToD1(this.state, now, true);
      }
      await this.loadCheckpoints();
    });
  }

  saveState(now) {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO room_state (id, json, updated_at) VALUES (1, ?, ?)",
      JSON.stringify(this.state),
      now
    );
  }

  async syncSessionToD1(state, now, isActive = true) {
    if (!this.env.DB || !state) return;
    try {
      const sid = state.sessionId || "demo";
      const json = JSON.stringify(state);
      if (isActive) {
        await this.env.DB.batch([
          this.env.DB.prepare("UPDATE sessions SET is_active = 0 WHERE session_id != ?").bind(sid),
          this.env.DB.prepare(
            "INSERT OR REPLACE INTO sessions (session_id, state_json, is_active, updated_at) VALUES (?, ?, 1, ?)"
          ).bind(sid, json, now),
        ]);
      } else {
        await this.env.DB.prepare(
          "INSERT OR REPLACE INTO sessions (session_id, state_json, is_active, updated_at) VALUES (?, ?, 0, ?)"
        )
          .bind(sid, json, now)
          .run();
      }
      this.lastD1Sync = now;
    } catch {
      // Keep DO authoritative if transient D1 error occurs
    }
  }

  scheduleD1Sync(now, force = false) {
    if (!this.env.DB) return;
    if (!force && now - this.lastD1Sync < 5000) return;
    this.lastD1Sync = now;
    this.ctx.waitUntil(this.syncSessionToD1(this.state, now, true));
  }

  async saveCheckpointToD1(sessionId, label, carryHouses, now, replaceSameLabel = false) {
    if (!this.env.DB) return;
    try {
      const json = JSON.stringify(carryHouses);
      if (replaceSameLabel) {
        await this.env.DB.batch([
          this.env.DB.prepare("DELETE FROM checkpoints WHERE session_id = ? AND label = ?").bind(
            sessionId,
            label
          ),
          this.env.DB.prepare(
            "INSERT INTO checkpoints (session_id, label, houses_json, created_at) VALUES (?, ?, ?, ?)"
          ).bind(sessionId, label, json, now),
        ]);
      } else {
        await this.env.DB.prepare(
          "INSERT INTO checkpoints (session_id, label, houses_json, created_at) VALUES (?, ?, ?, ?)"
        )
          .bind(sessionId, label, json, now)
          .run();
      }
      await this.loadCheckpoints();
    } catch {
      // Ignore transient D1 failure
    }
  }

  async loadCheckpoints() {
    if (!this.env.DB) {
      this.checkpoints = [];
      return;
    }
    try {
      const res = await this.env.DB.prepare(
        "SELECT id, session_id, label, created_at FROM checkpoints ORDER BY created_at DESC LIMIT 40"
      ).all();
      this.checkpoints = (res.results || []).map((r) => ({
        id: r.id,
        sessionId: r.session_id,
        label: r.label,
        createdAt: r.created_at,
      }));
    } catch {
      this.checkpoints = [];
    }
  }

  async resolveCarryForSession(sessionId) {
    const meta = getSessionMeta(sessionId);
    if (!meta.prevSession || !this.env.DB) return null;
    try {
      const cp = await this.env.DB.prepare(
        "SELECT houses_json FROM checkpoints WHERE session_id = ? ORDER BY created_at DESC LIMIT 1"
      )
        .bind(meta.prevSession)
        .first();
      if (cp?.houses_json) return JSON.parse(cp.houses_json);

      const prevSess = await this.env.DB.prepare(
        "SELECT state_json FROM sessions WHERE session_id = ? LIMIT 1"
      )
        .bind(meta.prevSession)
        .first();
      if (prevSess?.state_json) {
        const parsed = normalizeState(JSON.parse(prevSess.state_json));
        return extractCarryHouses(parsed);
      }
    } catch {
      // Fall back to fresh start if lookup fails
    }
    return null;
  }

  buildExtraState() {
    return {
      cp: this.checkpoints,
      pinSet: Boolean(this.env.STAFF_PIN || this.env.HOST_PIN),
    };
  }

  async scheduleNextAlarm(now) {
    if (
      (!this.state.started && !this.state.countdownEnd && !this.state.auction && !this.state.skillEvent?.expiresAt) ||
      this.state.paused ||
      this.ctx.getWebSockets().length === 0
    ) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const next = nextEventAt(this.state, now);
    if (next !== null) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  broadcast(now) {
    const payload = JSON.stringify({
      type: "state",
      state: packState(this.state, now, this.buildExtraState()),
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        try {
          ws.close(1011, "Send failed");
        } catch {
          // Ignore already closed socket
        }
      }
    }
  }

  async handleRoomControl(msg, now) {
    if (msg.type === "switchSession") {
      const targetId = String(msg.sessionId || "");
      const targetMeta = SESSION_MAP[targetId];
      if (!targetMeta) return { ok: false, error: "Invalid session" };

      const curId = this.state.sessionId || "demo";
      if (curId === targetId) {
        return { ok: true, ack: `Already on ${targetMeta.label}` };
      }

      // Persist current session to D1 and save auto-checkpoint for real sessions
      const curMeta = getSessionMeta(curId);
      await this.syncSessionToD1(this.state, now, false);
      if (!curMeta.isDemo) {
        await this.saveCheckpointToD1(
          curId,
          `End of ${curMeta.label}`,
          extractCarryHouses(this.state),
          now,
          true
        );
      }

      // Load target session from D1 if already played, else seed from previous session's money & fuel
      let nextState = null;
      if (this.env.DB) {
        try {
          const row = await this.env.DB.prepare(
            "SELECT state_json FROM sessions WHERE session_id = ? LIMIT 1"
          )
            .bind(targetId)
            .first();
          if (row?.state_json) {
            nextState = normalizeState(JSON.parse(row.state_json));
          }
        } catch {
          nextState = null;
        }
      }
      if (!nextState) {
        const carryHouses = await this.resolveCarryForSession(targetId);
        nextState = createInitialState(now, Math.random, { sessionId: targetId, carryHouses });
      }

      this.state = nextState;
      this.saveState(now);
      await this.syncSessionToD1(this.state, now, true);
      await this.loadCheckpoints();
      return { ok: true, ack: `Switched to ${targetMeta.label}` };
    }

    if (msg.type === "saveCheckpoint") {
      const curMeta = getSessionMeta(this.state.sessionId);
      const label =
        String(msg.label || "").trim().slice(0, 64) ||
        `${curMeta.label} (${new Date(now).toISOString().slice(11, 16)} UTC)`;
      await this.syncSessionToD1(this.state, now, true);
      await this.saveCheckpointToD1(
        this.state.sessionId,
        label,
        extractCarryHouses(this.state),
        now,
        false
      );
      this.state.v++;
      return { ok: true, ack: `Saved checkpoint: ${label}` };
    }

    if (msg.type === "reset") {
      const curId = this.state.sessionId || "demo";
      const curMeta = getSessionMeta(curId);

      if (curMeta.isDemo) {
        this.state = createInitialState(now, Math.random, { sessionId: "demo" });
        this.saveState(now);
        await this.syncSessionToD1(this.state, now, true);
        return { ok: true, ack: "Demo session reset" };
      }

      const auth = await checkResetPin(msg.pin, this.env);
      if (!auth.ok) return { ok: false, error: auth.error };

      const mode = msg.mode === "full" ? "full" : "checkpoint";
      if (mode === "full") {
        const realIds = SESSIONS.filter((s) => !s.isDemo).map((s) => s.id);
        if (this.env.DB) {
          const placeholders = realIds.map(() => "?").join(",");
          await this.env.DB.batch([
            this.env.DB.prepare(`DELETE FROM sessions WHERE session_id IN (${placeholders})`).bind(...realIds),
            this.env.DB.prepare(`DELETE FROM checkpoints WHERE session_id IN (${placeholders})`).bind(...realIds),
          ]);
        }
        this.state = createInitialState(now, Math.random, { sessionId: "s1" });
        this.saveState(now);
        await this.syncSessionToD1(this.state, now, true);
        await this.loadCheckpoints();
        return { ok: true, ack: "Full game reset (Session 1 fresh start)" };
      }

      // Checkpoint reset (defaults to previous session's checkpoint)
      let carryHouses = null;
      let cpLabel = curMeta.prevSession ? getSessionMeta(curMeta.prevSession).label : "Fresh Start";
      const cpId = Number(msg.checkpointId);
      if (cpId > 0 && this.env.DB) {
        const cp = await this.env.DB.prepare(
          "SELECT houses_json, label FROM checkpoints WHERE id = ? LIMIT 1"
        )
          .bind(cpId)
          .first();
        if (!cp?.houses_json) return { ok: false, error: "Selected checkpoint not found" };
        carryHouses = JSON.parse(cp.houses_json);
        cpLabel = cp.label;
      } else {
        carryHouses = await this.resolveCarryForSession(curId);
      }

      this.state = createInitialState(now, Math.random, { sessionId: curId, carryHouses });
      this.saveState(now);
      await this.syncSessionToD1(this.state, now, true);
      return { ok: true, ack: `${curMeta.label} reset from ${cpLabel}` };
    }

    return null;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const url = new URL(request.url);
    const role = sanitizeRole(url.searchParams.get("role"));
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role });

    const now = Date.now();
    if (advanceGame(this.state, now)) {
      this.saveState(now);
      this.scheduleD1Sync(now);
    }
    server.send(
      JSON.stringify({
        type: "state",
        state: packState(this.state, now, this.buildExtraState()),
      })
    );
    await this.scheduleNextAlarm(now);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      ws.send(JSON.stringify({ type: "err", error: "Invalid JSON" }));
      return;
    }

    if (msg?.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", serverNow: Date.now() }));
      return;
    }

    const { role } = ws.deserializeAttachment() || { role: "team" };
    const now = Date.now();
    const adv = advanceGame(this.state, now);

    const hadSanta = Boolean(this.state.santaClash);
    let res = null;
    if (["switchSession", "saveCheckpoint", "reset"].includes(msg.type)) {
      if (role !== "host" && role !== "staff") {
        res = { ok: false, error: "Staff/Host access required" };
      } else {
        res = await this.handleRoomControl(msg, now);
      }
    } else {
      res = applyAction(this.state, role, msg, now);
    }
    const tapResolvedSanta = hadSanta && !this.state.santaClash;

    if (adv || res.ok) {
      if (msg.type === "tap" && res.ok && !adv && !tapResolvedSanta) {
        if (now - this.lastTapBroadcast >= 120) {
          if (this.tapFlushTimer) {
            clearTimeout(this.tapFlushTimer);
            this.tapFlushTimer = null;
          }
          this.lastTapBroadcast = now;
          this.broadcast(now);
        } else if (!this.tapFlushTimer) {
          this.tapFlushTimer = setTimeout(() => {
            this.tapFlushTimer = null;
            const tNow = Date.now();
            this.lastTapBroadcast = tNow;
            if (this.ctx.getWebSockets().length > 0) {
              this.broadcast(tNow);
            }
          }, 120);
        }
      } else {
        if (this.tapFlushTimer) {
          clearTimeout(this.tapFlushTimer);
          this.tapFlushTimer = null;
        }
        this.saveState(now);
        const forceSync = [
          "switchSession",
          "saveCheckpoint",
          "reset",
          "grantSkill",
          "revokeSkill",
          "setJet",
          "setSantaCfg",
          "skillEvent",
          "useSkill",
          "startAuction",
          "endAuction",
          "cancelAuction",
          "setLeaderboard",
        ].includes(msg.type);
        this.scheduleD1Sync(now, forceSync);
        this.lastTapBroadcast = now;
        this.broadcast(now);
        await this.scheduleNextAlarm(now);
      }
    }

    if (!res.ok) {
      ws.send(JSON.stringify({ type: "err", error: res.error }));
    } else if (res.ack) {
      ws.send(JSON.stringify({ type: "ack", msg: res.ack }));
    }
  }

  async alarm() {
    const now = Date.now();
    const changed = advanceGame(this.state, now);
    if (changed) {
      this.saveState(now);
      this.scheduleD1Sync(now);
    }
    if (this.ctx.getWebSockets().length > 0) {
      this.broadcast(now);
    }
    await this.scheduleNextAlarm(now);
  }

  async webSocketClose(ws, code, reason) {
    try {
      ws.close(code || 1000, reason || "Closed");
    } catch {
      // Ignore already closed socket
    }
    if (this.ctx.getWebSockets().length === 0) {
      if (this.tapFlushTimer) {
        clearTimeout(this.tapFlushTimer);
        this.tapFlushTimer = null;
      }
      await this.syncSessionToD1(this.state, Date.now(), true);
      await this.ctx.storage.deleteAlarm();
    }
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // Ignore already closed socket
    }
    if (this.ctx.getWebSockets().length === 0) {
      if (this.tapFlushTimer) {
        clearTimeout(this.tapFlushTimer);
        this.tapFlushTimer = null;
      }
      await this.syncSessionToD1(this.state, Date.now(), true);
      await this.ctx.storage.deleteAlarm();
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "skyhouse-airlines" });
    }

    if (url.pathname === "/api/auth") {
      const role = sanitizeRole(url.searchParams.get("role"));
      const pin = url.searchParams.get("pin") || "";
      const ok = await checkRolePin(role, pin, env);
      return Response.json(
        { ok, needsPin: Boolean(role === "host" ? env.HOST_PIN : role === "staff" ? env.STAFF_PIN : "") },
        { status: ok ? 200 : 401 }
      );
    }

    if (url.pathname === "/ws") {
      const role = sanitizeRole(url.searchParams.get("role"));
      const pin = url.searchParams.get("pin") || "";
      if (!(await checkRolePin(role, pin, env))) {
        return new Response("Invalid PIN", { status: 401 });
      }
      const roomId = sanitizeRoom(url.searchParams.get("room"));
      const stub = env.GAME_ROOM.getByName(roomId);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
