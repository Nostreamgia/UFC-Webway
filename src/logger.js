import pino from "pino";
import { stripVTControlCharacters, styleText } from "node:util";

export const logText = (value, max = 80) =>
  typeof value === "string"
    ? stripVTControlCharacters(value)
        .replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

const identity = (jid = "") => {
  const [local, domain] = jid.split("@");
  return /^(?:s\.whatsapp\.net|lid)$/.test(domain ?? "")
    ? `${domain === "lid" ? "LID " : ""}••••${local.replace(/:\d+$/, "").slice(-4)}`
    : "unknown";
};
const safeCodes = new Set(
  "INVALID_URL INVALID_ARGUMENT VIDEO_UNAVAILABLE AGE_RESTRICTED PRIVATE_VIDEO REGION_BLOCKED MEMBERS_ONLY LIVE_STREAM BOT_CHECK RATE_LIMITED PO_TOKEN NO_SUITABLE_FORMAT FFMPEG_NOT_FOUND FFMPEG_FAILED NETWORK FILE_EXISTS EXTRACTOR ABORTED MEDIA_LIMIT ETIMEDOUT ECONNRESET ECONNREFUSED ENOTFOUND EAI_AGAIN ENOENT EACCES EADDRINUSE ENOSPC ERR_SQLITE_ERROR NAYRA_LEASE_HELD NAYRA_LEASE_LOST HTTP_STATUS INVALID_RESPONSE MISSING_INPUT INVALID_TARGET PLUGIN_RESTART_REQUIRED".split(
    " ",
  ),
);
export const diagnosticCode = (value) =>
  (Number.isInteger(value) && value >= 0 && value <= 65_535) ||
  safeCodes.has(value)
    ? value
    : undefined;
export function commandContext({
  target,
  prefix,
  chat,
  sender,
  senderIds,
  message,
  isGroup,
  interaction,
  chatName,
}) {
  return {
    command: target.command.name,
    plugin: target.plugin.manifest.id,
    prefix: logText(prefix, 8),
    chatType: isGroup ? "group" : "pm",
    chatId: isGroup ? logText(chat, 64) : identity(chat),
    chatName: isGroup ? logText(chatName) : "Private chat",
    senderName: logText(message?.pushName) || "Unknown sender",
    senderId: identity(
      senderIds?.find((id) => id.endsWith("@s.whatsapp.net")) ?? sender,
    ),
    via: interaction ? "button" : message?.agentOf ? "ai" : "text",
  };
}

const clock = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZoneName: "short",
});
const events = {
  control_panel_ready: "Project Nayra control panel ready",
  insecure_http_enabled:
    "Remote HTTP access enabled: login tokens and panel traffic are unencrypted",
  session_worker_ready: "Bot worker ready",
  session_connected: "WhatsApp connected",
  button_tap_failed: "A button tap could not be read; the sender was told",
  command_notice_failed: "Could not tell the sender why a command failed",
  session_disconnected: "WhatsApp disconnected",
  session_worker_failed: "Bot worker failed",
  session_start_failed: "Bot worker could not start",
  session_memory_restart: "Restarting bot after its memory limit",
  persona_fallback:
    "Nayra's stored system prompt is missing or was edited, so the basic prompt is in use",
  session_worker_starting: "Starting bot worker",
  session_worker_stopping: "Stopping bot worker",
  session_worker_exited: "Bot worker exited",
  session_restart_scheduled: "Bot worker restart scheduled",
  session_restart_exhausted: "Bot worker restart limit reached",
  session_connecting: "Connecting to WhatsApp",
  session_reconnect_scheduled: "WhatsApp reconnect scheduled",
  session_reconnect_exhausted: "WhatsApp reconnect limit reached",
  session_pairing_ready: "WhatsApp pairing is available",
  storage_ready: "Database ready",
  plugins_ready: "Plugins loaded",
  youtube_stage_started: "YouTube request started",
  youtube_stage_completed: "YouTube step completed",
  youtube_stage_failed: "YouTube step failed",
  youtube_server_blocked:
    "YouTube wants this server to sign in, which is common on a VPS. Set YT_COOKIES in .env (see YouTube downloads in docs/DEPLOYMENT.md)",
  revive_debug: "Revive debug",
  panel_stopped: "Project Nayra stopped",
  panel_failed: "Control panel failed",
  panel_lease_held:
    "Cannot start: another process still holds the database lease",
  panel_lease_lost: "Stopping: database lease ownership was lost",
  panel_port_in_use: "Cannot start: the control panel port is already in use",
  panel_host_unavailable:
    "WEB_HOST isn't an address of this machine (a VPS's public IP or domain usually isn't), so the dashboard only answers on 127.0.0.1. The bot is not affected",
  api_request_failed: "Dashboard request failed",
  plugin_reload_failed: "Plugin refresh failed",
  plugin_reload_completed: "Plugin refresh completed",
  plugin_watch_failed: "Plugin watcher failed",
  message_delivery_failed: "WhatsApp could not deliver a reply",
  dependency_console_output: "Dependency console output suppressed",
  worker_stderr_suppressed: "Worker diagnostic output suppressed",
  worker_output_suppressed: "Unstructured worker output suppressed",
};
const banner = [
  "  _   _    _ __   ______      _",
  " | \\ | |  / \\\\ \\ / /  _ \\    / \\",
  " |  \\| | / _ \\\\ V /| |_) |  / _ \\",
  " | |\\  |/ ___ \\| | |  _ <  / ___ \\",
  " |_| \\_/_/   \\_\\_| |_| \\_\\/_/   \\_\\",
].join("\n");

function releaseLog(row, paint) {
  const local =
    row.version ??
    (row.commit ? `git ${row.commit.slice(0, 12)}` : "development build");
  const line = (tone, text) => paint(tone, `[ NAYRA ] ${text}`) + "\n";
  switch (row.event) {
    case "release_start":
      return (
        `\n${banner}\n\n` +
        line("cyan", `${local}  |  Node.js ${row.node}  |  ${row.platform}`)
      );
    case "release_current":
      return line("green", `Up to date ✓  ${row.latest}`);
    case "release_available":
      return line(
        "yellow",
        `Update available  ${local} → ${row.latest}  |  https://github.com/FantoX/Nayra-MD/releases/latest`,
      );
    case "release_ahead":
      return line("cyan", `Local build ahead of ${row.latest}`);
    case "release_skipped": {
      const reason =
        row.reason === "private_or_no_release"
          ? "private repository or no published release"
          : (row.reason?.replaceAll("_", " ") ?? "unavailable");
      return line("gray", `Update check skipped (${reason})`);
    }
  }
}

export function formatLog(row, { color = false } = {}) {
  const paint = (format, text) =>
    color
      ? styleText(format, String(text), { validateStream: false })
      : String(text);
  if (row.session === "panel" && row.event?.startsWith("release_")) {
    const line = releaseLog(row, paint);
    if (line) return line;
  }
  const date = new Date(row.time),
    time = clock.format(Number.isFinite(date.getTime()) ? date : new Date());
  const heading = `${paint("gray", time)} ${paint("magenta", `[${logText(row.session, 32) || "panel"}]`)}`;
  const trace = row.traceId ? `#${row.traceId}` : null;
  const reason =
    typeof row.reason === "string"
      ? row.reason.replaceAll("_", " ")
      : typeof row.reason === "number"
        ? `reason ${row.reason}`
        : null;
  const error = [row.error, row.errorCode]
    .filter((value) => value !== undefined)
    .join(" / ");
  if (row.command && /^command_/.test(row.event)) {
    const status =
      {
        command_started: "Started",
        command_cancelled: "! Cancelled",
        command_completed: "✓ Completed",
        command_blocked: "! Blocked",
        command_dropped: ["chat_busy", "worker_busy"].includes(row.reason)
          ? "! Busy"
          : "! Rate limit",
        command_rejected: "! Rejected",
        command_failed: "✗ Failed",
        command_deadline: "! Timed out",
      }[row.event] ?? "Command event";
    const tone = row.level >= 50 ? "red" : row.level >= 40 ? "yellow" : "green";
    const source = row.chatType === "group" ? "GROUP" : "PM";
    const origin =
      [row.chatName, row.chatId].filter(Boolean).join(" / ") || "Unknown chat";
    const details = [
      row.plugin,
      row.via,
      Number.isInteger(row.replies)
        ? `${row.replies} reply ${row.replies === 1 ? "attempt" : "attempts"}`
        : null,
      reason,
      error,
      row.httpStatus ? `HTTP ${row.httpStatus}` : null,
    ]
      .filter((value) => value !== undefined && value !== null && value !== "")
      .map((value) => logText(String(value), 80))
      .join(" · ");
    const command = logText(row.invokedAs ?? row.command, 32);
    const canonical =
      row.invokedAs && row.invokedAs !== row.command ? ` (${row.command})` : "";
    return `${heading} ${paint("cyan", `COMMAND ${logText(row.prefix, 8)}${command}${canonical}`)} ${paint(tone, status)}${Number.isInteger(row.durationMs) ? ` · ${row.durationMs} ms` : ""}${trace ? ` · ${trace}` : ""} · ${paint("blue", source)} ${logText(origin, 145)} · ${logText(row.senderName) || "Unknown sender"}${row.senderId ? ` [${logText(row.senderId, 24)}]` : ""}${details ? ` · ${details}` : ""}\n`;
  }
  if (["moderation_action", "group_greeting"].includes(row.event)) {
    const action =
      {
        deleted_link: "✂️ Deleted a link",
        deleted_status_mention: "✂️ Deleted a status mention",
        reposted_deleted_message: "♻️ Re-posted a deleted message",
        welcome: "👋 Welcomed",
        goodbye: "👋 Said goodbye to",
      }[row.action] ?? logText(row.action);
    const who =
      row.event === "group_greeting"
        ? `${row.count} ${row.count === 1 ? "member" : "members"}`
        : `${logText(row.senderName) || "Unknown sender"}${row.senderId && row.senderId !== "unknown" ? ` [${logText(row.senderId, 24)}]` : ""}`;
    const origin =
      [row.chatName, row.chatId].filter(Boolean).join(" / ") || "Unknown chat";
    return `${heading} ${paint("cyan", "GROUP")} ${paint("green", action)} · ${logText(origin, 145)} · ${who}\n`;
  }
  if (/^chatbot_/.test(row.event)) {
    const status =
      {
        chatbot_replied: "✓ Replied",
        chatbot_blocked: "! Blocked by safety screen",
        chatbot_failed: "✗ Failed",
        chatbot_skipped: row.told === true ? "↩ Told the sender" : "· Skipped",
        chatbot_notice_failed: "✗ Could not tell the sender",
        chatbot_command:
          row.agentAction === "confirm"
            ? "▶ Offered a command"
            : "▶ Ran a command",
      }[row.event] ?? "Chatbot event";
    const tone = row.level >= 50 ? "red" : row.level >= 40 ? "yellow" : "green";
    const source = row.chatType === "group" ? "GROUP" : "PM";
    const origin =
      [row.chatName, row.chatId].filter(Boolean).join(" / ") || "Unknown chat";
    const details = [
      row.agentCommand && `command ${row.agentCommand}`,
      row.model && `model ${row.model}`,
      row.webSearch &&
        `🔎 web "${row.webSearch}"${row.searchModel ? ` via ${row.searchModel}` : ""}`,
      row.verdict &&
        `screen ${row.verdict}${row.guard ? ` (${row.guard})` : ""}`,
      row.quoted
        ? `quoted${row.screenedQuote === false ? " own reply" : ""}`
        : null,
      Number.isInteger(row.inputChars)
        ? `${row.inputChars}${Number.isInteger(row.outputChars) ? ` → ${row.outputChars}` : ""} chars`
        : null,
      row.style && `style ${row.style}`,
      reason,
      row.told === false ? "already told, over the chat limit" : null,
      error,
      row.httpStatus ? `HTTP ${row.httpStatus}` : null,
    ]
      .filter(Boolean)
      .map((value) => logText(String(value), 80))
      .join(" · ");
    const text = ["input", "quote", "output"]
      .filter((key) => typeof row[key] === "string" && row[key])
      .map((key) => `\n    ↳ ${key}: ${logText(row[key], 500)}`)
      .join("");
    return `${heading} ${paint("cyan", "CHATBOT")} ${paint(tone, status)}${Number.isInteger(row.durationMs) ? ` · ${row.durationMs} ms` : ""}${trace ? ` · ${trace}` : ""} · ${paint("blue", source)} ${logText(origin, 145)} · ${logText(row.senderName) || "Unknown sender"}${row.senderId ? ` [${logText(row.senderId, 24)}]` : ""}${details ? ` · ${details}` : ""}${text}\n`;
  }
  const label =
    row.level >= 50
      ? "ERROR"
      : row.level >= 40
        ? "WARN"
        : row.level < 30
          ? "DEBUG"
          : "INFO";
  let description =
    events[row.event] ?? logText(row.event).replaceAll("_", " ");
  if (row.event === "operator_action")
    description = `${logText(row.action).replaceAll("_", " ")} requested by ${logText(row.actor) || "operator"}`;
  if (row.event === "control_panel_ready" && row.port) {
    const host = ["0.0.0.0", "::"].includes(row.address)
      ? "127.0.0.1"
      : (row.address ?? "127.0.0.1");
    description += ` · http://${host.includes(":") ? `[${host}]` : host}:${row.port} · ${row.sessions ?? 1} account(s)`;
  }
  if (row.event === "session_pairing_ready")
    description += ` · scan it with: npm run cli -- qr --session ${logText(row.session, 32)}`;
  const details = [
    row.httpStatus
      ? `HTTP ${row.httpStatus}${row.method ? ` ${row.method}` : ""}`
      : null,
    trace,
    row.provider,
    row.stage,
    row.revive,
    row.database,
    Number.isInteger(row.pluginCount) ? `${row.pluginCount} plugins` : null,
    Number.isInteger(row.workerPid) ? `PID ${row.workerPid}` : null,
    Number.isInteger(row.rssMiB)
      ? `RSS ${row.rssMiB} MiB / limit ${row.limitMiB} MiB · JS heap ${row.heapMiB} MiB`
      : null,
    Number.isInteger(row.activeCommands)
      ? `${row.activeCommands} active jobs`
      : null,
    Number.isInteger(row.attempt) ? `attempt ${row.attempt}` : null,
    Number.isInteger(row.delayMs) ? `in ${row.delayMs} ms` : null,
    Number.isInteger(row.durationMs) ? `${row.durationMs} ms` : null,
    error || null,
    row.detail,
    reason,
    Number.isInteger(row.exitCode) ? `exit ${row.exitCode}` : null,
  ]
    .filter((value) => value !== undefined && value !== null)
    .join(" · ");
  return `${heading} ${paint(row.level >= 50 ? "red" : row.level >= 40 ? "yellow" : "green", label.padEnd(5))} ${description}${details ? ` · ${details}` : ""}\n`;
}
export function terminalWriter(
  config,
  stream = process.stdout,
  env = process.env,
) {
  const color =
    !Object.hasOwn(env, "NO_COLOR") &&
    env.FORCE_COLOR !== "0" &&
    ((Boolean(stream.isTTY) && env.TERM !== "dumb") ||
      (Boolean(env.FORCE_COLOR) && env.FORCE_COLOR !== "0"));
  return (row) =>
    stream.write(
      config.logFormat === "json"
        ? `${JSON.stringify(row)}\n`
        : formatLog(row, { color }),
    );
}

export function createLogger(config, destination) {
  return pino(
    {
      level: config.logLevel,
      base: {
        app: "project-nayra",
        session: config.sessionId,
        pid: process.pid,
      },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          "adminToken",
          "NAYRA_RELEASE_TOKEN",
          "authKey",
          "panelProxyToken",
          "chatbotKey",
          "groqKey",
          "aiProviders[*].apiKey",
          "GROQ_API_KEY",
          "GROQ_GIVEAWAY_UNLOCK_KEY",
          "OPENAI_API_KEY",
          "ANTHROPIC_API_KEY",
          "GEMINI_API_KEY",
          'headers["x-api-key"]',
          "headers.x-goog-api-key",
          "headers.X-Subscription-Token",
          "headers.Authorization",
          "phone",
          "qr",
          "code",
          "creds",
          "keys",
          "req.headers.authorization",
          'req.headers["x-nayra-proxy-token"]',
        ],
        censor: "[redacted]",
      },
      serializers: {
        err: (error) => ({
          type: error?.name ?? "Error",
          code: diagnosticCode(error?.code),
          status:
            Number.isInteger(error?.status) &&
            error.status >= 400 &&
            error.status <= 599
              ? error.status
              : undefined,
        }),
      },
    },
    destination,
  );
}

export function bridgeConsole(logger) {
  const original = {};
  const rotations =
    /^(?:Closing session:|Opening session:|Removing old closed session:|Session already closed|Closing open session)/;
  for (const [method, level] of Object.entries({
    log: "info",
    info: "info",
    warn: "warn",
    error: "error",
    debug: "debug",
  })) {
    original[method] = console[method];
    console[method] = (...args) =>
      logger[
        rotations.test(typeof args[0] === "string" ? args[0] : "")
          ? "debug"
          : level
      ]({ source: "console", method }, "dependency_console_output");
  }
  return () => Object.assign(console, original);
}
