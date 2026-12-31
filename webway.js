// UFC Webway: the one authority on money for WhatsApp and Minecraft.
// Run: node --env-file=.env webway.js
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";

const RESERVE_CAP = 300, EARN_CAP = 1000, CODE_MS = 600_000;
class Fail extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const need = (ok, message, status) => { if (!ok) throw new Fail(message, status); };
const hash = (s) => createHash("sha256").update(String(s)).digest();
const text = (v) => typeof v === "string" && v.length > 0 && v.length <= 100;
const whole = (v) => Number.isSafeInteger(v) && v !== 0;

export function createWebway({ file = "webway.sqlite", botKey, servers = {} }) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0));
    CREATE TABLE IF NOT EXISTS identities(platform TEXT, userId TEXT, player INTEGER NOT NULL,
      PRIMARY KEY(platform,userId), UNIQUE(platform,player));
    CREATE TABLE IF NOT EXISTS holds(server TEXT, player INTEGER, amount INTEGER NOT NULL CHECK(amount>=0),
      PRIMARY KEY(server,player));
    CREATE TABLE IF NOT EXISTS ledger(caller TEXT, id TEXT, request TEXT, result TEXT, at INTEGER,
      PRIMARY KEY(caller,id));
    CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY, uuid TEXT UNIQUE, expires INTEGER);`);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const find = (platform, userId) =>
    get("SELECT player FROM identities WHERE platform=? AND userId=?", platform, userId)?.player;
  const create = (platform, userId) => {
    const player = Number(run("INSERT INTO players DEFAULT VALUES").lastInsertRowid);
    run("INSERT INTO identities VALUES(?,?,?)", platform, userId, player);
    return player;
  };
  const view = (server, player) => ({
    balance: get("SELECT balance FROM players WHERE id=?", player).balance,
    reserved: get("SELECT amount FROM holds WHERE server=? AND player=?", server, player)?.amount ?? 0,
  });
  const move = (player, amount) => {
    const next = get("SELECT balance FROM players WHERE id=?", player).balance + amount;
    need(next >= 0, "Not enough funds", 409);
    need(Number.isSafeInteger(next), "Balance too large");
    run("UPDATE players SET balance=? WHERE id=?", next, player);
  };
  const hold = (server, player, amount) =>
    run("INSERT INTO holds VALUES(?,?,?) ON CONFLICT DO UPDATE SET amount=excluded.amount", server, player, amount);
  const mc = (body) => {
    const player = find("minecraft", body.uuid);
    need(player, "Account not linked", 404);
    return player;
  };
  // A repeated id returns the first answer, so retries never move money twice.
  const once = (caller, body, work) => {
    need(text(body.id), "A unique transaction id is required");
    const request = JSON.stringify(body);
    const old = get("SELECT request,result FROM ledger WHERE caller=? AND id=?", caller, body.id);
    if (old) {
      need(old.request === request, "This id was used for a different request", 409);
      return JSON.parse(old.result);
    }
    const result = work();
    run("INSERT INTO ledger VALUES(?,?,?,?,?)", caller, body.id, request, JSON.stringify(result), Date.now());
    return result;
  };

  const bot = {
    balance({ userId }) {
      need(text(userId), "userId required");
      return view("", find("whatsapp", userId) ?? create("whatsapp", userId));
    },
    transaction(body) {
      need(text(body.userId) && whole(body.amount), "userId and whole amount required");
      return once("bot", body, () => {
        const player = find("whatsapp", body.userId) ?? create("whatsapp", body.userId);
        move(player, body.amount);
        return view("", player);
      });
    },
    link({ userId, code }) {
      need(text(userId) && text(code), "userId and code required");
      const row = get("SELECT uuid FROM codes WHERE code=? AND expires>?", code, Date.now());
      need(row, "Invalid or expired code", 404);
      need(!find("minecraft", row.uuid), "That Minecraft account is already linked", 409);
      const player = find("whatsapp", userId) ?? create("whatsapp", userId);
      need(!get("SELECT 1 FROM identities WHERE platform='minecraft' AND player=?", player),
        "You already linked a Minecraft account", 409);
      run("INSERT INTO identities VALUES('minecraft',?,?)", row.uuid, player);
      run("DELETE FROM codes WHERE code=?", code);
      return { linked: true };
    },
  };

  const game = {
    code({ uuid }) {
      need(text(uuid), "uuid required");
      run("DELETE FROM codes WHERE uuid=? OR expires<=?", uuid, Date.now());
      const code = String(randomInt(10_000_000, 100_000_000));
      run("INSERT INTO codes VALUES(?,?,?)", code, uuid, Date.now() + CODE_MS);
      return { code };
    },
    balance(body, server) { return view(server, mc(body)); },
    // Move money from the shared wallet into this server's offline reserve.
    reserve(body, server) {
      return once(server, { ...body, op: "reserve" }, () => {
        const player = mc(body);
        const { balance, reserved } = view(server, player);
        const add = Math.max(0, Math.min(RESERVE_CAP - reserved, balance));
        move(player, -add);
        hold(server, player, reserved + add);
        return view(server, player);
      });
    },
    // Negative amount: spent from the reserve. Positive: earned in Minecraft.
    transaction(body, server) {
      need(whole(body.amount) && body.amount <= EARN_CAP, `Whole amount up to ${EARN_CAP} required`);
      return once(server, { ...body, op: "transaction" }, () => {
        const player = mc(body);
        if (body.amount > 0) move(player, body.amount);
        else {
          const left = view(server, player).reserved + body.amount;
          need(left >= 0, "More than the reserve holds", 409);
          hold(server, player, left);
        }
        return view(server, player);
      });
    },
    // Only call after every queued spend has been sent.
    release(body, server) {
      return once(server, { ...body, op: "release" }, () => {
        const player = mc(body);
        move(player, view(server, player).reserved);
        hold(server, player, 0);
        return view(server, player);
      });
    },
  };

  const same = (a, b) => Boolean(b) && timingSafeEqual(hash(a), hash(b));
  function call(key, path, body) {
    const [, side, action] = path.split("/");
    let server = "";
    const table = side === "bot" ? bot : side === "server" ? game : null;
    need(table && Object.hasOwn(table, action), "Not found", 404);
    if (side === "bot") need(same(key, botKey), "Unauthorized", 401);
    else {
      server = Object.keys(servers).find((name) => same(key, servers[name]));
      need(server, "Unauthorized", 401);
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = table[action](body, server);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const http = createServer(async (req, res) => {
    let status = 200, out;
    try {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        need(raw.length < 4000, "Too large", 413);
      }
      need(req.method === "POST", "Not found", 404);
      const key = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      out = call(key, req.url, JSON.parse(raw || "{}"));
    } catch (error) {
      status = error.status ?? 500;
      out = { error: error.status ? error.message : "Request failed" };
      if (!error.status) console.error(error);
    }
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
  });
  return { call, http, db };
}

if (import.meta.main ?? process.argv[1]?.endsWith("webway.js")) {
  const { WEBWAY_BOT_KEY: botKey, WEBWAY_SERVER_TOKEN: token } = process.env;
  if (!botKey || botKey.length < 32 || !token || token.length < 32 || botKey === token)
    throw new Error("Set two different 32+ character values: WEBWAY_BOT_KEY and WEBWAY_SERVER_TOKEN");
  createWebway({ botKey, servers: { survival: token } }).http.listen(8787, "127.0.0.1", () =>
    console.log("UFC Webway on http://127.0.0.1:8787"));
}
