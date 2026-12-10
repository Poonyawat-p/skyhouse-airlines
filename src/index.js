import { DurableObject } from "cloudflare:workers";
import {
  advanceGame,
  applyAction,
  createInitialState,
  nextEventAt,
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
        this.state = JSON.parse(rows[0].json);
        if (this.state.started === undefined) this.state.started = false;
      } else {
        const now = Date.now();
        this.state = createInitialState(now);
        this.saveState(now);
      }
    });
  }

  saveState(now) {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO room_state (id, json, updated_at) VALUES (1, ?, ?)",
      JSON.stringify(this.state),
      now
    );
  }

  async scheduleNextAlarm(now) {
    if ((!this.state.started && !this.state.countdownEnd) || this.state.paused || this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const next = nextEventAt(this.state, now);
    if (next !== null) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  broadcast(now) {
    const payload = JSON.stringify({ type: "state", state: packState(this.state, now) });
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
    }
    server.send(JSON.stringify({ type: "state", state: packState(this.state, now) }));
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
    const res = applyAction(this.state, role, msg, now);

    if (adv || res.ok) {
      this.saveState(now);
      this.broadcast(now);
      await this.scheduleNextAlarm(now);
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
      return Response.json({ ok, needsPin: Boolean(role === "host" ? env.HOST_PIN : role === "staff" ? env.STAFF_PIN : "") }, { status: ok ? 200 : 401 });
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
