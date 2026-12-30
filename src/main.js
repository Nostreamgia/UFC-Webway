import { loadEnvironment, readPanelConfig } from "./config.js";
import { createLogger, bridgeConsole, terminalWriter } from "./logger.js";
import { openStore } from "./storage/index.js";
import { acquireLease } from "./storage/lease.js";
import { RuntimeSettings } from "./control/settings.js";
import { Supervisor } from "./control/supervisor.js";
import { Access } from "./control/access.js";
import { Audit, LogBuffer } from "./control/logs.js";
import { createWebServer } from "./web/server.js";
import { listenHost } from "./web/host.js";
import { operatorAlerts } from "./control/operator-alerts.js";
import { resolve } from "node:path";
import { localBuild, checkRelease } from "./core/release.js";

const envFile = resolve(".env");
const inheritedPrefix = process.env.PREFIX;
loadEnvironment(envFile);
const releaseToken = process.env.NAYRA_RELEASE_TOKEN?.trim();
delete process.env.NAYRA_RELEASE_TOKEN;
const env = { ...process.env };
const config = readPanelConfig(env);
const logs = new LogBuffer();
logs.on("entry", terminalWriter(config));
let buffer = "";
const logger = createLogger(
  { ...config, sessionId: "panel" },
  {
    write(chunk) {
      buffer += chunk.toString();
      if (buffer.length > 131072) buffer = "";
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        try {
          logs.push(JSON.parse(line), "panel");
        } catch {}
      }
    },
  },
);
bridgeConsole(logger);
let store, lease, manager, server, heartbeat, stopping;
async function shutdown(code = 0) {
  if (stopping) return stopping;
  stopping = (async () => {
    clearInterval(heartbeat);
    const timeout = setTimeout(() => process.exit(1), 15000).unref();
    try {
      if (server?.listening) {
        server.close();
        server.closeAllConnections();
      }
      await manager?.close();
      await lease?.close();
      await store?.close();
    } catch (err) {
      logger.error({ err }, "shutdown_failed");
      code = 1;
    }
    clearTimeout(timeout);
    logger.info({ exitCode: code }, "panel_stopped");
    process.exit(code);
  })();
  return stopping;
}
// Why startup failed, without the keys and passwords an error can quote.
function failureDetail(err) {
  let text = String(err?.message ?? "");
  for (const [key, value] of Object.entries(env))
    if (/KEY|TOKEN|SECRET|PASS|COOKIE|_UR[IL]$/.test(key) && value.length >= 8)
      text = text.replaceAll(value, "[hidden]");
  return text.replace(/\/\/[^/\s@]+@/g, "//[hidden]@");
}
function fatal(err) {
  const event =
    {
      NAYRA_LEASE_HELD: "panel_lease_held",
      NAYRA_LEASE_LOST: "panel_lease_lost",
      EADDRINUSE: "panel_port_in_use",
    }[err?.code] ?? "panel_failed";
  logger.fatal({ err, detail: failureDetail(err) }, event);
  void shutdown(1);
}
process.on("SIGTERM", () => {
  void shutdown();
});
process.on("SIGINT", () => {
  void shutdown();
});
process.on("message", (message) => {
  if (message === "shutdown") void shutdown();
});
process.on("uncaughtException", fatal);
process.on("unhandledRejection", fatal);
try {
  if (logger.isLevelEnabled("info")) {
    const build = await localBuild();
    logger.info(build, "release_start");
    if (env.NAYRA_UPDATE_CHECK !== "false")
      void checkRelease(build, releaseToken)
        .then(({ event, ...fields }) =>
          logger.info({ ...build, ...fields }, event),
        )
        .catch(() =>
          logger.info({ reason: "github_unavailable" }, "release_skipped"),
        );
  }
  store = await openStore(config);
  store.onError?.(fatal);
  lease = await acquireLease({ ...config, sessionId: "__control__" });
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
  const settings = new RuntimeSettings(store, config, env, {
    envFile,
    inheritedPrefix,
  });
  await settings.load();
  const access = new Access(store, config);
  await access.load();
  const audit = new Audit(store, config);
  const pairingTerminal =
    !process.send && process.stdin.isTTY && process.stderr.isTTY
      ? process.stderr
      : undefined;
  manager = new Supervisor({
    config,
    store,
    settings,
    logs,
    logger,
    pairingTerminal,
    operatorAlert: operatorAlerts(env, logger),
    access,
  });
  server = createWebServer({
    config,
    manager,
    store,
    access,
    audit,
    logs,
    logger,
  });
  const host = await listenHost(config.webHost);
  if (host !== config.webHost) logger.warn("panel_host_unavailable");
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(config.webPort, host, done);
  });
  server.on("error", fatal);
  logger.info(
    {
      address: host,
      port: config.webPort,
      sessions: config.sessions.length,
    },
    "control_panel_ready",
  );
  if (process.send) process.send("ready");
  for (const id of config.sessions)
    if (settings.profile(id).running)
      void manager
        .start(id)
        .catch((err) => logger.error({ err }, "session_start_failed"));
} catch (error) {
  fatal(error);
}
