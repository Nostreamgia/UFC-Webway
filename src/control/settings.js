import { randomUUID } from "node:crypto";
import { readConfig, readEnvFile } from "../config.js";
import { sealedStore } from "../storage/crypto.js";
import { httpError } from "./access.js";

export const editableEnvironment = Object.freeze({
  PREFIX: "Command prefix",
  OWNER_NUMBERS: "Phone numbers that are always Nayra's mods",
  LOG_LEVEL: "Log level",
  REVIVE_DEBUG: "Trace revive requests in logs (true/false)",
  PLUGIN_GITHUB_USER: "Official plugin account",
  GEMINI_MODEL: "Gemini model",
  GROQ_MODELS: "Groq text models (comma-separated)",
  AI_VOICE_ENABLED: "Allow Groq voice questions (true/false)",
  ALLOW_PM_CHATBOT:
    "Allow Nayra's mods to enable AI replies for all PMs (true/false)",
  PM_AUTO_REPLY_LIST: "PM auto-reply list",
  PM_AUTO_REPLY_EXCEPTION: "PM auto-reply exceptions",
  CONNECT_ON_START: "Connect on startup",
  AUTO_STATUS_VIEW: "Automatically view incoming statuses (true/false)",
  AUTO_STATUS_REACT: "Automatically react to incoming statuses (true/false)",
  AUTO_READ_MESSAGES: "Automatically mark messages read (true/false)",
  AUTO_REACT_MESSAGES: "Automatically react to messages (true/false)",
  AUTO_MESSAGE_SCOPE: "Message automation scope (pm/group/all)",
  AUTO_REACT_EMOJIS: "Reaction emoji choices (comma-separated)",
  AUTO_ACTION_RATE: "Automatic actions per minute",
  AUTO_TYPING: "Show typing and recording before replies (true/false)",
  MARK_ONLINE_ON_CONNECT: "Mark online when connected (true/false)",
  AUTO_REJECT_CALLS: "Reject incoming individual calls (true/false)",
  USER_RATE: "Commands per user per minute",
  OUTBOUND_RATE: "Outgoing actions per window",
  OUTBOUND_WINDOW_MS: "Outgoing window in milliseconds",
  MAX_CONCURRENT_COMMANDS: "Concurrent chats",
  COMMAND_TIMEOUT_MS: "Command time limit in milliseconds (empty for no limit)",
  MENU_MEDIA:
    "Nayra's picture in replies: image or MP4 (assets/ file or https URL)",
  AUTH_CHECKPOINT_MS: "Auth checkpoint interval in milliseconds",
});

export class RuntimeSettings {
  constructor(store, config, env, { envFile, inheritedPrefix } = {}) {
    this.db = sealedStore(store, config, "control:settings");
    this.config = config;
    this.hostSessions = [...config.sessions];
    this.env = { ...env };
    this.envFile = envFile;
    this.inheritedPrefix = inheritedPrefix;
    this.pending = Promise.resolve();
  }
  async load() {
    this.data = (await this.db.get("profiles")) ?? {
      revision: randomUUID(),
      profiles: {},
    };
    this.config.sessions = this.sessionIds(this.data);
  }
  sessionIds(data) {
    const added = data.addedSessions ?? [];
    if (
      !Array.isArray(added) ||
      added.length > 32 ||
      added.some(
        (id) => typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(id),
      ) ||
      new Set(added).size !== added.length
    )
      throw new Error("Invalid saved bot session list.");
    const sessions = [...new Set([...this.hostSessions, ...added])];
    if (sessions.length > 32)
      throw new Error(
        "At most 32 bot sessions are supported. Check SESSIONS and saved panel bots.",
      );
    return sessions;
  }
  async addSession(id) {
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(id))
      throw httpError(
        400,
        "Use 1–32 lowercase letters, digits or hyphens, starting with a letter or digit.",
      );
    await this.change(() => {
      if (this.config.sessions.includes(id))
        throw httpError(
          409,
          "That bot name already exists. Choose another name or select the existing bot.",
        );
      if (this.config.sessions.length >= 32)
        throw httpError(409, "The 32-bot limit has been reached.");
      return {
        ...this.data,
        revision: randomUUID(),
        addedSessions: [...(this.data.addedSessions ?? []), id],
        profiles: {
          ...this.data.profiles,
          [id]: {
            overrides: this.data.profiles[id]?.overrides ?? {},
            running: false,
            connect: false,
          },
        },
      };
    });
  }
  profile(id) {
    if (!this.config.sessions.includes(id))
      throw httpError(404, "Unknown session.");
    return (
      (Object.hasOwn(this.data.profiles, id)
        ? this.data.profiles[id]
        : null) ?? {
        overrides: {},
        running: true,
        connect: this.config.connectOnStart,
      }
    );
  }
  async retireSession(id) {
    await this.change(() => {
      const added = this.data.addedSessions ?? [];
      if (!added.includes(id))
        throw httpError(
          400,
          "Only dashboard-created sessions can be retired. Host-defined sessions are managed in .env.",
        );
      return {
        ...this.data,
        revision: randomUUID(),
        addedSessions: added.filter((session) => session !== id),
        profiles: {
          ...this.data.profiles,
          [id]: { ...this.profile(id), running: false, connect: false },
        },
      };
    });
  }
  deploymentPrefix() {
    return (
      (this.envFile
        ? (readEnvFile(this.envFile).PREFIX ?? this.inheritedPrefix)
        : this.env.PREFIX) ?? "-"
    );
  }
  workerEnv(id, profile = this.profile(id), defaultPrefix = this.env.PREFIX) {
    return {
      ...this.env,
      ...profile.overrides,
      PREFIX: profile.overrides.PREFIX || defaultPrefix,
      SESSION_ID: id,
      NAYRA_WORKER: "1",
      CONNECT_ON_START: String(profile.connect),
      SESSIONS: this.config.sessions.join(","),
    };
  }
  environment(id, defaultPrefix = this.deploymentPrefix()) {
    const profile = this.profile(id);
    const env = this.workerEnv(id, profile, defaultPrefix);
    const defaults = {
      OWNER_NUMBERS: "",
      LOG_LEVEL: "info",
      REVIVE_DEBUG: "false",
      PLUGIN_GITHUB_USER: "FantoX",
      GEMINI_MODEL: this.config.chatbotModel,
      GROQ_MODELS: this.config.groqModels.join(","),
      AI_VOICE_ENABLED: "false",
      ALLOW_PM_CHATBOT: "false",
      PM_AUTO_REPLY_LIST: [...this.config.pmAutoReplyList]
        .map((id) => id.split("@")[0])
        .join(","),
      PM_AUTO_REPLY_EXCEPTION: [...this.config.pmAutoReplyException]
        .map((id) => id.split("@")[0])
        .join(","),
      CONNECT_ON_START: "false",
      AUTO_STATUS_VIEW: "false",
      AUTO_STATUS_REACT: "false",
      AUTO_READ_MESSAGES: "false",
      AUTO_REACT_MESSAGES: "false",
      AUTO_MESSAGE_SCOPE: "pm",
      AUTO_REACT_EMOJIS: "❤️,👍,🔥",
      AUTO_ACTION_RATE: "10",
      AUTO_TYPING: "true",
      MARK_ONLINE_ON_CONNECT: "false",
      AUTO_REJECT_CALLS: "false",
      USER_RATE: "10",
      OUTBOUND_RATE: "20",
      OUTBOUND_WINDOW_MS: "60000",
      MAX_CONCURRENT_COMMANDS: "4",
      COMMAND_TIMEOUT_MS: "",
      MENU_MEDIA: "assets/nayra-intro.mp4",
      AUTH_CHECKPOINT_MS: "60000",
    };
    return {
      revision: this.data.revision,
      fields: Object.entries(editableEnvironment).map(([key, label]) =>
        key === "PREFIX"
          ? {
              key,
              label,
              value: env.PREFIX,
              overridden: Boolean(profile.overrides.PREFIX),
              defaultValue: defaultPrefix,
            }
          : {
              key,
              label,
              value: profile.overrides[key] ?? this.env[key] ?? defaults[key],
              overridden: Object.hasOwn(profile.overrides, key),
            },
      ),
      protected: [
        "PANEL_PROXY_TOKEN",
        "AUTH_KEY",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "GROQ_API_KEY",
        "GROQ_GIVEAWAY_UNLOCK_KEY",
        "OPENROUTER_API_KEY",
        "CEREBRAS_API_KEY",
        "FREESOUND_API_KEY",
        "GIPHY_API_KEY",
        "YT_COOKIES",
        "ADMIN_TOKEN",
        "DATABASE_URL",
        "MONGODB_URI",
        "SESSIONS",
        "SQLITE_PATH",
      ].map((key) => ({ key, configured: Boolean(env[key]), editable: false })),
    };
  }
  change(update) {
    const task = this.pending.then(async () => {
      const data = update();
      const sessions = this.sessionIds(data);
      await this.db.set("profiles", data);
      this.data = data;
      this.config.sessions = sessions;
    });
    this.pending = task.catch(() => {});
    return task;
  }
  async intent(id, update) {
    await this.change(() => ({
      ...this.data,
      revision: randomUUID(),
      profiles: {
        ...this.data.profiles,
        [id]: { ...this.profile(id), ...update },
      },
    }));
  }
  async update(id, values, revision) {
    if (revision !== this.data.revision)
      throw httpError(
        409,
        "Settings changed in another tab. Reload before saving.",
      );
    if (
      !values ||
      typeof values !== "object" ||
      Array.isArray(values) ||
      Object.entries(values).some(
        ([key, value]) =>
          !Object.hasOwn(editableEnvironment, key) ||
          (value !== null &&
            (typeof value !== "string" || value.length > 2048)),
      )
    )
      throw httpError(
        400,
        "Only the listed operational environment values can be changed here.",
      );
    const overrides = { ...this.profile(id).overrides };
    for (const [key, value] of Object.entries(values)) {
      if (value === null || (key === "PREFIX" && value === ""))
        delete overrides[key];
      else overrides[key] = value;
    }
    const defaultPrefix = this.deploymentPrefix();
    try {
      readConfig(
        this.workerEnv(id, { ...this.profile(id), overrides }, defaultPrefix),
      );
    } catch {
      throw httpError(
        400,
        "One or more environment values are invalid. Check numbers, owners, prefix, and log level.",
      );
    }
    await this.change(() => {
      if (revision !== this.data.revision)
        throw httpError(
          409,
          "Settings changed in another tab. Reload before saving.",
        );
      return {
        ...this.data,
        revision: randomUUID(),
        profiles: {
          ...this.data.profiles,
          [id]: {
            ...this.profile(id),
            overrides,
            ...(Object.hasOwn(values, "CONNECT_ON_START")
              ? {
                  connect:
                    (overrides.CONNECT_ON_START ??
                      this.env.CONNECT_ON_START) === "true",
                }
              : {}),
          },
        },
      };
    });
    return this.environment(id, defaultPrefix);
  }
}
