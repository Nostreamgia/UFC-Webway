import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { isCommandPrefix, readConfig } from "./config.js";
import { createLogger, bridgeConsole } from "./logger.js";
import { openStore } from "./storage/index.js";
import { acquireLease } from "./storage/lease.js";
import { PluginRegistry } from "./plugins/registry.js";
import { PluginManager } from "./plugins/install.js";
import { Dispatcher } from "./core/dispatcher.js";
import { CommandError } from "./core/moderation.js";
import { Usage } from "./core/usage.js";
import { personaSource } from "./core/ai-persona.js";
import { BotSession } from "./session.js";
import { createAuthState } from "./storage/auth.js";
import { contactIds, resolveIds, userIds } from "./core/identity.js";

if (!process.send || process.env.NAYRA_WORKER !== "1")
  throw new Error("Start the control panel with npm start.");
const config = readConfig();
const logger = createLogger(config);
bridgeConsole(logger);
const legacyRateSettings = [
  "PM_RATE",
  "GROUP_USER_RATE",
  "GROUP_RATE",
  "RATE_WINDOW_MS",
].filter((key) => process.env[key]);
if (legacyRateSettings.length)
  logger.warn(
    {
      ignored: legacyRateSettings,
      userRate: config.userRate,
      hint: "Set USER_RATE (commands per user per minute) instead.",
    },
    "legacy_rate_settings_ignored",
  );
let store,
  lease,
  registry,
  dispatcher,
  session,
  usage,
  heartbeat,
  reporter,
  usageTimer,
  closing;
const started = Date.now();
const reply = (message) =>
  new Promise((done, reject) => {
    if (!process.connected) return reject(new Error("Control channel closed"));
    process.send(message, (error) => (error ? reject(error) : done()));
  });
let pendingPrefix;
const chatControls = new Map();
async function chatControl(action, name, chat, signal) {
  const id = randomUUID();
  const pending = Promise.withResolvers();
  chatControls.set(id, pending);
  const abort = () => pending.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [result] = await Promise.all([
      pending.promise,
      reply({ type: "chat_control", id, action, name, chat }),
    ]);
    return result;
  } finally {
    signal.removeEventListener("abort", abort);
    chatControls.delete(id);
  }
}
async function setPrefix(value) {
  if (value !== "" && !isCommandPrefix(value))
    throw new CommandError(
      "Use 1 to 8 characters without spaces for the prefix.",
    );
  if (pendingPrefix)
    throw new CommandError("A prefix change is already running.");
  const id = randomUUID();
  const { promise, resolve, reject } = Promise.withResolvers();
  pendingPrefix = { id, resolve, reject };
  const timer = setTimeout(
    () =>
      reject(
        new CommandError(
          "Prefix update timed out. Check the dashboard to see which prefix is active.",
        ),
      ),
    8000,
  ).unref();
  try {
    const [prefix] = await Promise.all([
      promise,
      reply({ type: "prefix_change", id, value }),
    ]);
    return prefix;
  } finally {
    clearTimeout(timer);
    pendingPrefix = null;
  }
}
const status = () => ({
  ...session.snapshot(),
  session: config.sessionId,
  database: config.dbDriver,
  prefix: config.prefix,
  plugins: registry.list(),
  stats: dispatcher.stats,
  activeCommands: dispatcher.controllers.size,
  memory: {
    rss: process.memoryUsage().rss,
    heap: process.memoryUsage().heapUsed,
  },
  uptime: Math.floor((Date.now() - started) / 1000),
  pid: process.pid,
  limits: {
    user: config.userRate,
    windowMs: config.rateWindowMs,
    outbound: config.outboundRate,
    outboundWindowMs: config.outboundWindowMs,
  },
});
async function close(reason = "worker_stopping") {
  if (closing) return closing;
  closing = (async () => {
    logger.info({ reason }, "session_worker_stopping");
    clearInterval(heartbeat);
    clearInterval(reporter);
    clearInterval(usageTimer);
    registry?.close();
    try {
      await session?.close();
      await dispatcher?.close(reason);
      await usage?.flush();
    } finally {
      try {
        await lease?.close();
      } finally {
        await store?.close();
      }
    }
  })();
  return closing;
}
function fatal(err) {
  logger.fatal({ err }, "session_worker_failed");
  const deadline = setTimeout(() => process.exit(1), 12_000).unref();
  void close()
    .catch(() => {})
    .finally(() => {
      clearTimeout(deadline);
      process.exit(1);
    });
}
for (const event of ["uncaughtException", "unhandledRejection"])
  process.on(event, fatal);
for (const event of ["SIGINT", "SIGTERM", "disconnect"])
  process.on(event, () => {
    void close().finally(() => process.exit(0));
  });

try {
  store = await openStore(config);
  store.onError?.(fatal);
  lease = await acquireLease(config);
  logger.info({ database: config.dbDriver }, "storage_ready");
  let renewing = false;
  heartbeat = setInterval(() => {
    if (renewing) return;
    renewing = true;
    void lease
      .renew()
      .catch(fatal)
      .finally(() => {
        renewing = false;
      });
  }, 5000).unref();
  registry = new PluginRegistry([
    resolve("plugins/builtin"),
    resolve("plugins/installed"),
  ]);
  await registry.scan();
  logger.info({ pluginCount: registry.list().length }, "plugins_ready");
  // The stored system prompt failed its integrity check (missing or edited).
  if (personaSource !== "sealed") logger.warn("persona_fallback");
  await registry.watch(logger);
  const pluginManager = new PluginManager({
    registry,
    githubUser: config.pluginGithubUser,
  });
  usage = new Usage(store, config);
  dispatcher = new Dispatcher({
    config,
    registry,
    pluginManager,
    workflowAlert: (event, metadata) => {
      void reply({ type: "operator_alert", event, metadata }).catch(() => {});
    },
    usage,
    store,
    logger,
    groupName: (chat) => session?.groups.get(chat)?.subject,
    requestRestart: () => reply({ type: "restart_requested" }),
    setPrefix,
    chatControl,
  });
  session = new BotSession({
    config,
    store,
    dispatcher,
    logger,
    fatal,
    onJoinRequest: process.env.OPERATOR_WEBHOOK_URL
      ? () => {
          void reply({
            type: "operator_alert",
            event: "join_request_received",
          }).catch(() => {});
        }
      : undefined,
  });
  session.auth = await createAuthState(store, config, fatal);
  let groupCache = null;
  let groupCacheAt = 0;
  let busy = false;
  process.on("message", (request) => {
    if (request?.type === "chat_control_result") {
      const pending = chatControls.get(request.id);
      if (request.error) pending?.reject(new CommandError(request.error));
      else pending?.resolve(request.result);
      return;
    }
    if (request?.type === "prefix_result") {
      if (isCommandPrefix(request.prefix)) config.prefix = request.prefix;
      if (pendingPrefix?.id === request.id) {
        if (request.error)
          pendingPrefix.reject(new CommandError(request.error));
        else pendingPrefix.resolve(config.prefix);
      }
      return;
    }
    if (
      !request ||
      request.type !== "request" ||
      typeof request.id !== "string"
    )
      return;
    void (async () => {
      if (closing)
        throw Object.assign(new Error("Session is stopping."), { status: 409 });
      if (busy)
        throw Object.assign(new Error("Another session action is running."), {
          status: 409,
        });
      busy = true;
      try {
        let result = { ok: true };
        const { action, data = {} } = request;
        if (action === "status") result = status();
        else if (action === "solitaire-web")
          result = await dispatcher.solitaireWebRequest(
            session.state === "connected" ? session.socket : null,
            data,
          );
        else if (action === "player-web")
          result = await dispatcher.playerWebRequest(
            session.state === "connected" ? session.socket : null,
            data,
          );
        else if (action === "connect") {
          groupCache = null;
          await session.connect();
        } else if (action === "disconnect") {
          groupCache = null;
          await session.disconnect();
        } else if (action === "pair")
          result = { code: await session.pair(data.phone) };
        else if (action === "qr") result = { qr: session.snapshot().qr };
        else if (action === "reload") await registry.scan();
        else if (action === "shutdown")
          await close(
            ["memory_limit", "worker_reboot"].includes(data.reason)
              ? data.reason
              : "worker_stopping",
          );
        else if (action === "usage") {
          await usage.flush();
          result = await usage.read(data.day, data.after);
        } else if (action === "game-dashboard") {
          const { gameDashboard } = await import("./core/game-dashboard.js");
          result = await gameDashboard(
            dispatcher,
            session.state === "connected" ? session.socket : null,
            data.chat,
            data.week,
          );
        } else if (action === "approved-gallery") {
          result = await (
            await dispatcher.getEconomy()
          ).approvedGallery(data, AbortSignal.timeout(10_000));
        } else if (action === "workflows") {
          const workflows = dispatcher.workflows;
          const chat = data.chat;
          const requireGroup = async (admin = false) => {
            if (
              !/^\d{5,30}(?:-\d{1,20})?@g\.us$/.test(chat ?? "") ||
              session.state !== "connected"
            )
              throw new CommandError("Select a group on a connected account.");
            const socket = session.socket;
            if (admin) {
              const botIds = await resolveIds(socket, contactIds(socket.user));
              return dispatcher.groups.context({
                socket,
                chat,
                senderIds: botIds,
                botIds,
                signal: AbortSignal.timeout(10_000),
                beforeAction() {
                  if (
                    !dispatcher.limiter.take(
                      "outbound",
                      config.outboundRate,
                      config.outboundWindowMs,
                    )
                  )
                    throw new CommandError(
                      "The outgoing action limit has been reached. Try again shortly.",
                    );
                },
              });
            }
            await socket.groupMetadata(chat);
          };
          switch (data.operation) {
            case "schedules":
              result = { rows: await workflows.jobs() };
              break;
            case "schedule-preview":
              result = dispatcher.workflows.schedulePlan(chat, data);
              break;
            case "schedule":
              await requireGroup();
              result = await workflows.schedule(chat, data);
              break;
            case "cancel":
              result = await workflows.cancelJob(data.id);
              break;
            case "reports":
              result = { rows: await workflows.reports() };
              break;
            case "assign":
            case "resolve":
              result = await workflows.reports(
                data.operation,
                data.id,
                data.actor,
              );
              break;
            case "requests":
              result = {
                rows: await (await requireGroup(true)).joinRequests(),
              };
              break;
            case "approve":
            case "reject":
              result = {
                jid: await (
                  await requireGroup(true)
                ).joinRequest(data.operation, data.jid),
              };
              break;
            case "answer":
              if (data.value !== undefined) await requireGroup();
              result = {
                value:
                  (await workflows.answers(
                    chat,
                    data.kind,
                    data.key,
                    data.value,
                  )) ?? null,
              };
              break;
            default:
              throw new CommandError("Unknown workflow action.");
          }
        } else if (action === "groups" || action === "leave-group") {
          if (session.state !== "connected")
            throw Object.assign(
              new Error(
                "Connect this session to load current WhatsApp groups.",
              ),
              { status: 409 },
            );
          if (action === "groups") {
            if (
              !groupCache ||
              data.refresh ||
              Date.now() - groupCacheAt > 60_000
            ) {
              const groups = await session.socket.groupFetchAllParticipating();
              groupCache = Object.values(groups).map((group) => ({
                id: group.id,
                name: group.subject,
                members: group.participants?.length ?? group.size ?? 0,
                description: group.desc?.slice(0, 300) ?? "",
              }));
              groupCacheAt = Date.now();
            }
            result = {
              groups: groupCache,
              count: groupCache.length,
              fetchedAt: new Date(groupCacheAt).toISOString(),
            };
          } else {
            if (!/^\d{1,30}(?:-\d{1,20})?@g\.us$/.test(data.group))
              throw Object.assign(new Error("Invalid group ID."), {
                status: 400,
              });
            if (
              !dispatcher.limiter.take(
                "outbound",
                config.outboundRate,
                config.outboundWindowMs,
              )
            )
              throw Object.assign(
                new Error("Outgoing action limit reached. Try later."),
                { status: 429 },
              );
            await session.socket.groupLeave(data.group);
            groupCache = null;
          }
        } else if (action === "policy")
          result = await dispatcher.moderation.read();
        else if (action === "moderate") {
          const botIds = await resolveIds(
            session.socket ?? {},
            contactIds(session.socket?.user ?? session.auth?.state.creds.me),
          );
          const api = dispatcher.moderation.api({
            isModerator: true,
            canChangeMods: data.owner === true,
            botIds,
            signal: AbortSignal.timeout(15_000),
          });
          if (data.operation === "mode") await api.setMode(data.value);
          else if (data.operation === "pm") await api.setPm(data.value);
          else if (data.operation === "ban-group")
            await api.setGroup(data.target, data.enabled);
          else if (["ban-user", "moderator"].includes(data.operation)) {
            const ids = await resolveIds(
              session.socket ?? {},
              userIds(data.target),
            );
            await api.setUser(
              data.operation === "moderator" ? "moderators" : "bannedUsers",
              ids,
              data.enabled,
            );
          } else
            throw Object.assign(new Error("Unknown moderation action."), {
              status: 400,
            });
          result = await dispatcher.moderation.read();
        } else if (action === "logout") {
          if (session.state !== "connected")
            throw Object.assign(
              new Error(
                "Connect before logging out so WhatsApp can revoke this linked device.",
              ),
              { status: 409 },
            );
          await session.socket.logout();
          await session.disconnect();
          await session.clearAuth();
        } else
          throw Object.assign(new Error("Unknown session action."), {
            status: 404,
          });
        await reply({ type: "response", id: request.id, result });
        if (action === "shutdown") process.exit(0);
      } finally {
        busy = false;
      }
    })().catch((error) => {
      logger.error({ err: error }, "worker_action_failed");
      void reply({
        type: "response",
        id: request.id,
        error:
          error.status || error.name === "CommandError"
            ? error.message
            : "Session action failed. Check permissions and session logs.",
        status: error.status ?? (error.name === "CommandError" ? 400 : 500),
      }).catch(() => {});
    });
  });
  let reporting = false;
  let printedQr;
  const report = async () => {
    if (reporting || !process.connected || closing) return;
    reporting = true;
    try {
      const { qr, code, ...snapshot } = status();
      await reply({ type: "status", status: snapshot });
      if (process.env.NAYRA_TERMINAL_QR === "1" && qr !== printedQr) {
        printedQr = qr;
        if (qr && session.snapshot().qr === qr)
          await reply({
            type: "terminal_qr",
            qr,
            expiresAt: snapshot.expiresAt,
          });
      }
    } finally {
      reporting = false;
    }
  };
  reporter = setInterval(() => {
    void report().catch(fatal);
  }, 2000).unref();
  usageTimer = setInterval(() => {
    void usage
      .flush()
      .catch((err) => logger.warn({ err }, "usage_flush_failed"));
    const socket = session.state === "connected" ? session.socket : null;
    void dispatcher.maintainEconomy(
      socket,
      () => session.state === "connected" && session.socket === socket,
    );
  }, 15_000).unref();
  void dispatcher.maintainEconomy(null);
  logger.info("session_worker_ready");
  await report();
  if (config.connectOnStart) await session.connect();
} catch (error) {
  fatal(error);
}

import "./economy/goofy.js";
