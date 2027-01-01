// Website front end for Nayra: the real dispatcher and plugins, with a fake socket
// in place of WhatsApp. Put this file and webchat.html in src/, then run from the
// project folder: node src/webchat.js
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID, randomInt } from "node:crypto";
import { loadEnvironment, readConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { openStore } from "./storage/index.js";
import { PluginRegistry } from "./plugins/registry.js";
import { PluginManager } from "./plugins/install.js";
import { Dispatcher } from "./core/dispatcher.js";
import { Usage } from "./core/usage.js";

loadEnvironment();
// A separate "web" session keeps website data apart from your WhatsApp session.
const config = readConfig({ ...process.env, SESSIONS: "web", SESSION_ID: "web" });
config.autoTyping = false;
config.outboundRate = 600; // the default of 20 a minute is for WhatsApp safety

const logger = createLogger(config);
const store = await openStore(config);
const registry = new PluginRegistry([resolve("plugins/builtin"), resolve("plugins/installed")]);
await registry.scan();
const usage = new Usage(store, config);
const dispatcher = new Dispatcher({
  config, registry, store, logger, usage,
  pluginManager: new PluginManager({ registry, githubUser: config.pluginGithubUser }),
});

mkdirSync("data", { recursive: true });
let db = { users: {}, book: [] };
try {
  db = JSON.parse(readFileSync("data/webchat.json", "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const save = () => writeFileSync("data/webchat.json", JSON.stringify(db));
const inbox = new Map(); // jid -> replies waiting for the browser

function media(value, mimetype) {
  if (Buffer.isBuffer(value)) return `data:${mimetype};base64,${value.toString("base64")}`;
  const url = String(value?.url ?? "");
  if (/^https:/.test(url)) return url;
  return media(readFileSync(url), mimetype);
}

// Testers can only use these commands.
const ALLOWED = new Set(`menu help wallet bal bank bonus daily weekly monthly streak work fishing fish
mine hunt sell shop buy einventory cooldowns leaderboard profile slot coinflip quiz beg rummage
scheme postmeme escapade goober trinkets startjourney party pokedex pokemart bag roast excuse eightball rate wyr rps`.split(/\s+/));
const MENU = `*UFC ATOMIC*

*Money*
-wallet -bonus -daily -work -leaderboard

*Games*
-beg -rummage -scheme -postmeme -escapade
-fishing -mine -hunt -quiz -slot -coinflip

*Party fun*
-roast -excuse -eightball -rate -wyr -rps rock

*Pets and loot*
-goober -trinkets

*Pokémon*
-startjourney charmander
-party`;

const socket = {
  user: { id: "10000000000@s.whatsapp.net", name: "Nayra" },
  async sendMessage(jid, content) {
    const out = { text: content.text ?? content.caption ?? "" };
    const types = { image: "image/png", video: "video/mp4", audio: "audio/mpeg",
      sticker: "image/webp", document: "application/octet-stream" };
    for (const [type, mime] of Object.entries(types))
      if (content[type]) {
        out.type = type;
        out.src = media(content[type], content.mimetype ?? mime);
        out.name = content.fileName;
      }
    if (out.text || out.src) inbox.set(jid, [...(inbox.get(jid) ?? []), out].slice(-30));
    return { key: { id: randomUUID(), remoteJid: jid, fromMe: true } };
  },
  // No relayMessage on purpose: Nayra then sends pictures with typed choices.
  async sendPresenceUpdate() {},
  async profilePictureUrl() {},
};

setInterval(() => {
  usage.flush().catch((err) => logger.warn({ err }, "usage_flush_failed"));
  dispatcher.maintainEconomy(socket, () => true); // reminders and lottery results
}, 15_000);

async function body(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw new Error("Too large");
  }
  return JSON.parse(raw);
}

const api = {
  join({ name }) {
    name = String(name ?? "").trim().slice(0, 20);
    const taken = Object.values(db.users).some((u) => u.name.toLowerCase() === name.toLowerCase());
    if (!name || taken) return { error: "Pick a different nickname." };
    if (Object.keys(db.users).length >= 500) return { error: "The site is full." };
    const token = randomUUID();
    db.users[token] = { name, jid: `999${randomInt(1e9, 1e10)}@s.whatsapp.net` };
    save();
    return { token, name };
  },
  send(data, user) {
    const text = String(data.text ?? "").slice(0, 2000);
    const say = (reply) => inbox.set(user.jid, [...(inbox.get(user.jid) ?? []), { text: reply }]);
    const word = text.startsWith(config.prefix)
      ? text.slice(config.prefix.length).trim().split(/\s+/)[0].toLowerCase() : "";
    // Tester lockdown is off unless WEBCHAT_LOCKDOWN=1 is in .env.
    const locked = process.env.WEBCHAT_LOCKDOWN === "1";
    if (locked && (word === "menu" || word === "help")) { say(MENU); return {}; }
    if (word === "chess") { say("Play here: open the ♟ chess link under the chat, or add /chess to this site’s address."); return {}; }
    if (locked && !ALLOWED.has(word)) { say("That isn’t open to testers yet. Try -menu."); return {}; }
    dispatcher.accept({
      key: { id: randomUUID(), remoteJid: user.jid, fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: user.name,
      message: { conversation: text },
    }, socket);
    return {};
  },
  poll(data, user) {
    const replies = inbox.get(user.jid) ?? [];
    inbox.delete(user.jid);
    return { replies, book: db.book };
  },
  sign(data, user) {
    const text = String(data.text ?? "").trim().slice(0, 200);
    if (text) db.book = [{ name: user.name, text, at: new Date().toLocaleDateString() }, ...db.book].slice(0, 100);
    save();
    return {};
  },
};

createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/chess") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(new URL("./chess.html", import.meta.url)));
    }
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(new URL("./webchat.html", import.meta.url)));
    }
    const action = req.url.slice(1);
    if (req.method !== "POST" || !Object.hasOwn(api, action) ||
        req.headers["content-type"] !== "application/json")
      return res.writeHead(404).end();
    const data = await body(req);
    const user = Object.hasOwn(db.users, data.token) ? db.users[data.token] : null;
    const result = action === "join" ? api.join(data)
      : user ? api[action](data, user) : { error: "Create a user first." };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  } catch (err) {
    logger.warn({ err }, "webchat_request_failed");
    res.writeHead(400).end();
  }
}).listen(Number(process.env.PORT ?? process.env.WEBCHAT_PORT ?? 8080), process.env.WEBCHAT_HOST ?? "127.0.0.1", function () {
  console.log(`Nayra website: http://127.0.0.1:${this.address().port}`);
});

import "./economy/goofy.js";
