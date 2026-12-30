import { MODS_ONLY } from "../../src/core/moderation.js";
import { modsOnly } from "../../src/plugins/manifest.js";
import { commandAvailable } from "../../src/plugins/requirements.js";
import { createHash } from "node:crypto";
import { REPO_URL, repositoryText } from "../../src/core/repository.js";
import { bar, duration, panel, row } from "../../src/economy/format.js";

const SUPPORT_URL = "https://cutt.ly/AtlasSupport";

function pageOf(rows, requested, title, hint) {
  const pages = [""];
  for (const row of rows) {
    if (pages.at(-1).length + row.length > 3300) pages.push("");
    pages[pages.length - 1] += `${row}\n`;
  }
  const page = requested === undefined ? 1 : Number(requested);
  if (!Number.isSafeInteger(page) || page < 1 || page > pages.length)
    return `Choose a page from 1 to ${pages.length}.\n${hint}`;
  return `${title}\n\n${pages[page - 1].trim() || "No plugins available."}\n\nPage ${page}/${pages.length}\n${hint}`;
}

const SMALL_CAPS = "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ";
const smallCaps = (text) =>
  text.replace(
    /[a-z]/gi,
    (char) => SMALL_CAPS[char.toLowerCase().charCodeAt(0) - 97],
  );

export const SECTIONS = {
  "community-workflows": ["📅", "Community workflows"],
  economy: ["💠", "Economy"],
  casino: ["🎰", "Casino"],
  social: ["💞", "Guilds, pets & dating"],
  puzzles: ["🧩", "Quizzes & puzzles"],
  collectibles: ["🎴", "Collectible cards"],
  core: ["🎐", "Core"],
  "file-convert": ["📁", "File converter"],
  converter: ["🔄", "Converter"],
  "text-tools": ["✍️", "Text tools"],
  utility: ["🧰", "Utility"],
  lookup: ["🔍", "Search & lookup"],
  fun: ["🎮", "Fun"],
  pokemon: ["🐾", "Pokémon"],
  reactions: ["🎭", "Reactions"],
  group: ["🏮", "Group management"],
  moderator: ["🛡️", "Mods"],
  anime: ["🌸", "Anime"],
  assistant: ["🤖", "Assistant"],
  "board-games": ["♟️", "Board games"],
  "bot-operator": ["🛰️", "Bot operator"],
  creative: ["🎨", "Creative"],
  downloaders: ["📥", "Downloaders"],
  "football-scores": ["⚽", "Football scores"],
  "legacy-tools": ["🗞️", "News, words & coins"],
  "meme-cards": ["😹", "Meme cards"],
  "party-games": ["🎉", "Party games"],
  player: ["🕹️", "Player desk"],
  search: ["🔎", "Search"],
  tools: ["🛠️", "Tools"],
};

function uptime() {
  const seconds = Math.floor(process.uptime());
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ${seconds % 60}s`;
}

async function loadBanner(menuMedia, log) {
  try {
    return await menuMedia?.();
  } catch (error) {
    log.warn({ err: error }, "menu_media_failed");
  }
}

function renderMenu(plugins, { prefix, senderName, limit }) {
  const total = plugins.reduce((sum, p) => sum + p.commands.length, 0);
  const blocks = plugins.map(({ id, commands }) => {
    const names = commands.map((item) => item.name);
    const [icon, label] = SECTIONS[id] ?? ["📌", id.replaceAll("-", " ")];
    const rows = [];
    for (let i = 0; i < names.length; i += 3)
      rows.push(
        `    ❯  ${names
          .slice(i, i + 3)
          .map((name) => `${prefix}${name}`)
          .join(", ")}`,
      );
    return `╭─❖ ${icon} *${smallCaps(label)}* ❖\n${rows.join("\n")}\n╰──────────────────`;
  });
  const name = senderName.replace(/[*_~`]/g, "").trim() || "there";
  const intro = [
    `${smallCaps("Hello")} *${name}* 👋`,
    `${smallCaps("I am")} *${smallCaps("Nayra")}*, ${smallCaps("a WhatsApp bot")}`,
    "",
    `🎀 *${smallCaps("Prefix")}* : \`${prefix}\``,
    `📦 *${smallCaps("Commands")}* : *${total}* ${smallCaps("available")}`,
    `🕐 *${smallCaps("Uptime")}* : ${uptime()}`,
  ].join("\n");
  const text = [
    intro,
    "",
    blocks.join("\n\n"),
    "",
    `💡 \`${prefix}menu <command>\` ${smallCaps("for details")}`,
    `📂 \`${prefix}menu <category>\` ${smallCaps("for one topic")}, ${smallCaps("like")} \`${prefix}menu pokemon\``,
    "",
    `${smallCaps("Powered by")} © *${smallCaps("Nayra")}*`,
  ].join("\n");
  if (text.length <= limit) return text;
  const summary = plugins
    .map(
      ({ id, commands }) => `• ${SECTIONS[id]?.[1] ?? id} (${commands.length})`,
    )
    .join("\n");
  const hint = `Send ${prefix}menu categories to browse all ${plugins.length} categories.`;
  const index = [intro, summary, hint].join("\n\n");
  return index.length <= limit ? index : [intro, hint].join("\n\n");
}

const titleOf = (id) => {
  const label = SECTIONS[id]?.[1] ?? id.replaceAll("-", " ");
  return label[0].toUpperCase() + label.slice(1);
};

// Other words people use for a category. Its ID and title always work too.
const CATEGORY_WORDS = {
  assistant: ["ai", "chatbot"],
  "board-games": ["board", "boardgame", "boardgames", "games", "game"],
  "bot-operator": ["bot", "sessions"],
  casino: ["gambling", "gamble", "betting"],
  collectibles: ["cards", "card", "collectible"],
  "community-workflows": ["workflows", "events", "reminders", "polls"],
  converter: ["conversion", "units"],
  creative: ["logos", "design"],
  downloaders: ["download", "downloads", "downloader", "media", "music"],
  economy: ["eco", "money", "ncr"],
  "file-convert": ["file", "files", "sticker", "stickers", "pdf"],
  "football-scores": ["football", "soccer", "scores"],
  group: ["groups", "admin", "admins"],
  "meme-cards": ["meme", "memes"],
  moderator: ["mod", "mods", "moderation"],
  "party-games": ["party", "partygames"],
  pokemon: ["poke", "pokémon", "pkmn"],
  puzzles: ["puzzle", "quiz", "quizzes"],
  reactions: ["reaction"],
  search: ["web"],
  social: ["guild", "guilds", "pet", "pets", "dating"],
  "text-tools": ["text", "font", "fonts"],
  utility: ["utilities"],
};
const plain = (text) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "");

// The category a word names: "id" for its own ID or title, "word" for one of
// the looser words above, which must not hide a command of the same name.
function findCategory(plugins, query) {
  const wanted = plain(query);
  if (!wanted) return null;
  const exact = plugins.find(
    ({ id }) => plain(id) === wanted || plain(titleOf(id)) === wanted,
  );
  if (exact) return { plugin: exact, match: "id" };
  const loose = plugins.find(({ id }) =>
    CATEGORY_WORDS[id]?.some((word) => plain(word) === wanted),
  );
  return loose ? { plugin: loose, match: "word" } : null;
}

// Every command in one category, split into pages that fit one message.
function categoryPages(commands, prefix) {
  const pages = [[]];
  let size = 0;
  for (const { name, description } of commands) {
    const line = `▸ *${prefix}${name}* — ${description}`;
    if (size + line.length > 3000) {
      pages.push([]);
      size = 0;
    }
    pages.at(-1).push(line);
    size += line.length + 1;
  }
  return pages.map((lines) => lines.join("\n"));
}

// The command someone asked about, with or without the prefix.
function commandName(query, prefix) {
  const lower = query.toLowerCase();
  return lower.startsWith(prefix) ? lower.slice(prefix.length) : lower;
}

// Built-in names have no dashes any more, so -menu thug-life means thuglife.
const isNamed = (item, name) =>
  [name, name.replaceAll("-", "")].some(
    (value) =>
      item.name === value ||
      item.aliases?.includes(value) ||
      item.formerly?.includes(value),
  );

function findCommand(plugins, query, prefix) {
  const name = commandName(query, prefix);
  return plugins.some((plugin) =>
    plugin.commands.some((item) => isNamed(item, name)),
  );
}

function describe(plugins, query, prefix, available = commandAvailable) {
  const name = commandName(query, prefix);
  for (const plugin of plugins)
    for (const item of plugin.commands)
      if (isNamed(item, name)) {
        const access = modsOnly(item) ? "Nayra's mods" : "Everyone";
        const names = (list) =>
          list.map((alias) => `${prefix}${alias}`).join(", ");
        return panel(
          [`📖 *${prefix}${item.name}*`, item.description],
          [
            item.usage &&
              row("⌨️", "Usage", `\`${prefix}${item.name} ${item.usage}\``),
            item.aliases?.length && row("🔁", "Aliases", names(item.aliases)),
            item.formerly?.length &&
              row("🕰️", "Old names", names(item.formerly)),
            row(
              "🔒",
              "Access",
              `${access}${item.groupOnly ? " · groups only" : ""}`,
            ),
            row(
              SECTIONS[plugin.id]?.[0] ?? "📌",
              "Category",
              titleOf(plugin.id),
            ),
          ],
          !available(item) && "⚠️ _Not set up on this bot._",
        );
      }
  return `No command called ${prefix}${name}. Send ${prefix}menu to see them all, or ${prefix}menu categories to browse by topic.`;
}

function pageButtons(command, page, pages) {
  if (pages < 2) return [];
  return [
    {
      text: "Previous",
      command: `${command} ${page === 1 ? pages : page - 1}`,
    },
    {
      text: "Next",
      command: `${command} ${page === pages ? 1 : page + 1}`,
    },
  ];
}

function requestedPage(value, pages, menuButton) {
  const page = Number(value ?? 1);
  return menuButton && Number.isSafeInteger(page)
    ? Math.min(page, pages)
    : page;
}

export default {
  name: "core",
  version: "0.2.0",
  commands: [
    {
      name: "menu",
      aliases: ["help", "h"],
      description:
        "Show commands, one category (menu pokemon) or one command's details",
    },
    {
      name: "ping",
      aliases: ["pingtest"],
      description: "Check whether Nayra responds",
    },
    {
      name: "alive",
      aliases: ["info", "uptime", "runtime"],
      description: "Show that Nayra is online, with uptime and version",
    },
    {
      name: "status",
      aliases: ["sys"],
      description: "Show process memory and uptime",
      moderatorOnly: true,
    },
    {
      name: "support",
      aliases: ["supportgc"],
      description: "Get the support group link",
    },
    {
      name: "script",
      aliases: ["repo", "source"],
      description: "Show Nayra's GitHub link and public repository stats",
    },
    {
      name: "restart",
      aliases: ["reboot"],
      moderatorOnly: true,
      description: "Restart the current bot account",
    },
    {
      name: "setprefix",
      moderatorOnly: true,
      description:
        "Set this bot's command prefix, or omit the argument to use the deployment prefix",
    },
    {
      name: "plugins",
      description: "List installed plugins",
      moderatorOnly: true,
    },
    {
      name: "pluginrelease",
      description: "Preview, update or roll back a plugin version",
      moderatorOnly: true,
    },
    { name: "pluginlist", description: "Browse official installable plugins" },
    {
      name: "revive",
      aliases: ["vv", "viewonce", "vo", "antiviewonce"],
      description:
        "Resend a quoted view-once image, video, or audio while available",
    },
    {
      name: "install",
      aliases: ["newcmd"],
      description: "Install a plugin from a Gist or raw URL",
      moderatorOnly: true,
    },
    {
      name: "uninstall",
      description: "Remove an installed plugin",
      moderatorOnly: true,
    },
  ],
  async run({
    command,
    args,
    reply,
    getPlugins,
    getOfficialPlugins,
    installPlugin,
    pluginRelease,
    uninstallPlugin,
    prefix,
    isModerator,
    isGroup,
    senderName,
    sendFile,
    menuMedia,
    banner,
    signal,
    log,
    reviveQuoted,
    interactive,
    restartSession,
    setPrefix,
    menuButton,
    botStatus,
    commandAvailable: availableHere,
  }) {
    // Everything about the bot itself comes with Nayra's own clip.
    const pictured = async (text, options) =>
      interactive
        ? interactive({
            text,
            public: true,
            ...options,
            ...(await banner?.()),
          })
        : reply(text);
    const mib = (bytes) =>
      bytes >= 1024 ** 3
        ? `${(bytes / 1024 ** 3).toFixed(1)} GiB`
        : `${(bytes / 1024 / 1024).toFixed(0)} MiB`;
    switch (command) {
      case "setprefix": {
        if (args.length > 1)
          return reply(
            `Use ${prefix}setprefix <prefix>, or ${prefix}setprefix to reset.`,
          );
        if (!isModerator || !setPrefix)
          return reply("Change the command prefix from the dashboard.");
        const next = await setPrefix(args[0] ?? "");
        return reply(
          args.length
            ? `Prefix set to ${next}. Try ${next}ping.`
            : `Using the deployment prefix ${next}. Try ${next}ping.`,
        );
      }
      case "revive":
        return reviveQuoted();
      case "ping":
        return pictured("🏓 *Pong!* Nayra is here.", {
          buttons: [
            { text: "Help menu", command: "menu" },
            { text: "Bot status", command: "alive" },
          ],
        });
      case "restart":
        if (!restartSession)
          return reply("Restart this account from the control panel.");
        await reply("Restarting this Nayra account.");
        return restartSession();
      case "alive":
      case "status": {
        const os = await import("node:os");
        const facts = (await botStatus?.()) ?? {};
        const plugins = getPlugins();
        const commands = plugins.reduce(
          (sum, plugin) => sum + plugin.commands.length,
          0,
        );
        const memory = process.memoryUsage();
        const used = os.totalmem() - os.freemem();
        const count = (n) => Number(n ?? 0).toLocaleString("en-US");
        const build = facts.version
          ? `v${facts.version.replace(/^v/, "")}${facts.commit ? ` · ${facts.commit}` : ""}`
          : facts.commit
            ? `build ${facts.commit}`
            : "development build";
        const latency =
          facts.latencyMs === null || facts.latencyMs === undefined
            ? null
            : facts.latencyMs < 1500
              ? "under a second"
              : `about ${Math.round(facts.latencyMs / 1000)}s`;
        const access = `${facts.mode ?? "public"} · private chats ${facts.pmEnabled === false ? "off" : "on"}`;
        const plural = (n, word) =>
          `${count(n)} ${word}${Number(n ?? 0) === 1 ? "" : "s"}`;
        const traffic = facts.stats
          ? `${plural(facts.stats.received, "message")} · ${plural(facts.stats.processed, "command")} · ${plural(facts.stats.buttons, "button tap")} · ${count(facts.stats.failed)} failed · ${count(facts.stats.dropped)} limited`
          : null;
        const limits = `${facts.userRate ?? "?"} commands/user/min · ${facts.outboundRate ?? "?"} replies/min · ${facts.active ?? 0}/${facts.maxConcurrent ?? "?"} running`;
        // Windows has no load average; only show it where it is real.
        const load =
          os.platform() === "win32"
            ? ""
            : ` · load ${os
                .loadavg()
                .map((n) => n.toFixed(2))
                .join(" / ")}`;
        const host = `${os.platform()} ${os.arch()} · ${os.cpus().length} cores${load}`;
        if (command === "status")
          return pictured(
            panel(
              [
                "🖥️ *SYSTEM STATUS*",
                `_Session ${facts.session ?? "main"} · Nayra ${build}_`,
              ],
              [
                "🤖 *Bot process*",
                row("🕐", "Uptime", duration(process.uptime() * 1000)),
                row(
                  "💾",
                  "Memory",
                  `${mib(memory.rss)} total · heap ${mib(memory.heapUsed)} / ${mib(memory.heapTotal)}`,
                ),
                row(
                  "🟢",
                  "Runtime",
                  `Node.js ${process.version} · PID ${process.pid}`,
                ),
                row(
                  "🔌",
                  "WhatsApp",
                  facts.connected ? "connected" : "not connected",
                ),
              ],
              [
                "🖥️ *Host*",
                row("⚙️", "System", host),
                row("🧠", "CPU", os.cpus()[0]?.model?.trim() || "unknown"),
                row("💽", "Memory", `${mib(used)} / ${mib(os.totalmem())}`),
                `      ${bar(used, os.totalmem())}`,
                row("⏱️", "Host uptime", duration(os.uptime() * 1000)),
              ],
              [
                "🎀 *Nayra*",
                row("🗄️", "Database", facts.database ?? "unknown"),
                row("🌐", "Access", access),
                row(
                  "🛡️",
                  "Moderation",
                  `${count(facts.moderators)} added mods · ${count(facts.bannedUsers)} banned users · ${count(facts.bannedGroups)} banned groups`,
                ),
                row(
                  "📦",
                  "Plugins",
                  `${count(plugins.length)} (${count(facts.externalPlugins)} external) · ${count(commands)} commands`,
                ),
                traffic && row("📊", "Since start", traffic),
                row("🚦", "Limits", limits),
                latency &&
                  row("⚡", "This reply", `received ${latency} after sending`),
              ],
            ),
            {
              buttons: [
                { text: "Help menu", command: "menu" },
                { text: "Plugins", command: "plugins" },
              ],
            },
          );
        const modView = isModerator && !(isGroup && menuButton);
        const aliveText = panel(
          [`⚡ *${smallCaps("Nayra is alive")}*`, `_Project Nayra ${build}_`],
          [
            row(
              "🟢",
              "Status",
              `online${latency ? ` · replied ${latency === "under a second" ? "in under a second" : `in ${latency}`}` : ""}`,
            ),
            row("🕐", "Uptime", uptime()),
            row("🎀", "Prefix", `\`${prefix}\``),
            row(
              "📦",
              "Commands",
              `${count(commands)} in ${count(plugins.length)} plugins`,
            ),
            row("🌐", "Mode", access),
            row("🟢", "Runtime", `Node.js ${process.version}`),
          ],
          modView && [
            "🔒 *Mod details*",
            row(
              "💾",
              "Memory",
              `${mib(memory.rss)} bot · ${mib(used)} / ${mib(os.totalmem())} host`,
            ),
            row("🖥️", "Host", `${host} · up ${duration(os.uptime() * 1000)}`),
            row("🗄️", "Database", facts.database ?? "unknown"),
            traffic && row("📊", "Since start", traffic),
            row("🚦", "Limits", limits),
          ],
          `${smallCaps("Powered by")} © *${smallCaps("Nayra")}*`,
        );
        return pictured(aliveText, {
          buttons: [
            { text: "Help menu", command: "menu" },
            { text: "Git Repo", command: "repo" },
            ...(isModerator
              ? [{ text: "System status", command: "status" }]
              : []),
          ],
        });
      }
      case "support": {
        const url = process.env.SUPPORT_GROUP_URL?.trim() || SUPPORT_URL;
        let parsed;
        try {
          parsed = new URL(url);
        } catch {}
        if (parsed?.protocol !== "https:" || parsed.username || parsed.password)
          return reply("Ask one of Nayra's mods for the support group invite.");
        return pictured(
          panel("🎀 *NAYRA SUPPORT*", [
            "💬 Ask questions and get help",
            "🐞 Report a problem",
            "👋 Meet other people who use Nayra",
            "",
            `🔗 ${parsed.href}`,
          ]),
          { buttons: [{ text: "Open support group", url: parsed.href }] },
        );
      }
      case "script":
        return pictured(await repositoryText({ signal }), {
          buttons: [
            { text: "Open on GitHub", url: REPO_URL },
            { text: "Report a problem", url: `${REPO_URL}/issues` },
          ],
        });
      case "pluginrelease": {
        const [operation, id, source, hash, base] = args;
        const active = getPlugins().find((plugin) => plugin.id === id);
        if (operation === "info" && active)
          return reply(
            `${id} v${active.version}\nSource: ${active.source ?? "local or unknown"}\nSHA-256: ${active.hash}\nPrevious: ${active.previousHash ?? "none"}`,
          );
        if (!id || !["preview", "update", "rollback"].includes(operation))
          return reply(
            `Use ${prefix}pluginrelease info <name>, preview <name> <url>, update <name> <url> <sha256> <base>, or rollback <name>.`,
          );
        try {
          const result = await pluginRelease(operation, id, source, hash, base);
          if (operation === "preview")
            return reply(
              `${id} v${result.version}\nCommands: ${result.commands.join(", ")}\n\n${prefix}pluginrelease update ${id} ${source} ${result.hash} ${result.base}`,
            );
          return reply(`Active ${id} checksum: ${result.hash}`);
        } catch (error) {
          if (error.name === "PluginError") return reply(error.message);
          throw error;
        }
      }
      case "plugins":
        return pictured(
          pageOf(
            getPlugins()
              .map((plugin) => ({
                ...plugin,
                title: titleOf(plugin.id),
                icon: SECTIONS[plugin.id]?.[0] ?? "📌",
              }))
              .sort((a, b) => a.title.localeCompare(b.title, "en"))
              .map(
                (plugin) =>
                  `${plugin.icon} *${plugin.title}* · ${plugin.commands.length} ${plugin.commands.length === 1 ? "command" : "commands"}\n      _${plugin.id} ${plugin.version}${plugin.builtin ? "" : " · added by you"}_`,
              ),
            args[0],
            `📦 *INSTALLED PLUGINS* · ${getPlugins().length}`,
            `💡 \`${prefix}plugins [page]\` · \`${prefix}uninstall <name>\``,
          ),
        );
      case "pluginlist": {
        try {
          const catalog = await getOfficialPlugins();
          const key = (plugin) =>
            createHash("sha256").update(plugin.url).digest("hex").slice(0, 24);
          if (args[0] === "show") {
            const plugin = catalog.plugins.find(
              (item) => key(item) === args[1],
            );
            if (!plugin) return reply("This plugin is no longer listed.");
            return pictured(
              `📦 *${plugin.name}*\n${plugin.description}\n\n🔗 ${plugin.url}`,
              { buttons: [{ text: "View source", url: plugin.url }] },
            );
          }
          if (!catalog.plugins.length)
            return reply("No official plugins available.");
          const size = 8;
          const pages = Math.ceil(catalog.plugins.length / size);
          const page = requestedPage(args[0], pages, menuButton);
          if (!Number.isInteger(page) || page < 1 || page > pages)
            return reply(`Choose a plugin page from 1 to ${pages}.`);
          const items = catalog.plugins.slice((page - 1) * size, page * size);
          const text = `📦 *OFFICIAL PLUGINS*\n_By ${catalog.owner} · page ${page}/${pages}_\n\nChoose a plugin to see its source.`;
          if (!interactive)
            return reply(
              `${text}\n\n${items.map((p) => `${p.name}\n${p.url}`).join("\n\n")}`,
            );
          return pictured(text, {
            listTitle: "Choose plugin",
            sections: [
              {
                title: "Plugins",
                rows: items.map((plugin) => ({
                  text:
                    plugin.name
                      .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
                      .slice(0, 40) || "Plugin",
                  command: `pluginlist show ${key(plugin)}`,
                })),
              },
            ],
            buttons: pageButtons("pluginlist", page, pages),
          });
        } catch (error) {
          log.error({ err: error }, "plugin_catalog_failed");
          return reply(
            "Could not load the official plugin list. Try again later.",
          );
        }
      }
      case "install":
      case "uninstall": {
        if (!isModerator) return reply(MODS_ONLY);
        if (!args[0] || args.length > (command === "install" ? 2 : 1))
          return reply(
            command === "install"
              ? `Use ${prefix}install <gist-or-raw-url> [sha256]`
              : `Use ${prefix}uninstall <plugin-name>`,
          );
        try {
          const name =
            command === "install"
              ? await installPlugin(args[0], args[1])
              : await uninstallPlugin(args[0]);
          return reply(
            command === "install"
              ? `Installed ${name}. Its commands are ready now.`
              : `Uninstalled ${name}. Its commands are disabled now.`,
          );
        } catch (error) {
          log.error({ err: error }, "plugin_operation_failed");
          return reply(
            error.name === "PluginError"
              ? error.message
              : "Plugin operation failed. Check the server event log and try again.",
          );
        }
      }
      default: {
        const available = availableHere ?? commandAvailable;
        const permitted = (item) => isModerator || !modsOnly(item);
        // Variants (listed: false) and commands missing their host settings
        // stay out of the listing; `menu <name>` still describes them.
        const visible = (item) =>
          permitted(item) &&
          (!item.groupOnly || isGroup) &&
          item.listed !== false &&
          available(item);
        const plugins = getPlugins()
          .map((p) => ({ ...p, commands: p.commands.filter(visible) }))
          .filter((p) => p.commands.length)
          .sort((a, b) => (b.id === "core") - (a.id === "core"));
        const navigation = [{ text: "Main menu", command: "menu" }];
        if (args[0] === "categories") {
          const pages = Math.ceil(plugins.length / 8),
            page = requestedPage(args[1], pages, menuButton);
          if (!Number.isInteger(page) || page < 1 || page > pages)
            return reply(`Choose a category page from 1 to ${pages}.`);
          const rows = plugins.slice((page - 1) * 8, page * 8).map((p) => ({
            text: (SECTIONS[p.id]?.[1] ?? p.id).slice(0, 40),
            command: `menu category ${p.id}`,
          }));
          const buttons = pageButtons("menu categories", page, pages);
          if (!buttons.length) buttons.push(...navigation);
          const text = `📂 *NAYRA · CATEGORIES*\n_Page ${page}/${pages}_\n\n${plugins
            .slice((page - 1) * 8, page * 8)
            .map(
              (p) =>
                `${SECTIONS[p.id]?.[0] ?? "📌"} *${titleOf(p.id)}* · ${p.commands.length}`,
            )
            .join("\n")}\n\nChoose a category to explore its commands.`;
          return interactive
            ? pictured(text, {
                listTitle: "Choose category",
                buttons,
                sections: [{ title: "Categories", rows }],
              })
            : reply(
                `${text}\n${rows.map((r) => `${r.text}: ${prefix}${r.command}`).join("\n")}\n${prefix}menu categories [page]`,
              );
        }
        if (args[0] === "category") {
          const plugin = plugins.find((p) => p.id === args[1]);
          if (!plugin)
            return reply(`That category is unavailable. Send ${prefix}menu.`);
          const pages = Math.ceil(plugin.commands.length / 8),
            page = requestedPage(args[2], pages, menuButton);
          if (!Number.isInteger(page) || page < 1 || page > pages)
            return reply(`Choose a category page from 1 to ${pages}.`);
          const commands = plugin.commands.slice((page - 1) * 8, page * 8);
          const text = `${SECTIONS[plugin.id]?.[0] ?? "📌"} *${titleOf(plugin.id)}* · page ${page}/${pages}\n\n${commands.map((c) => `▸ *${prefix}${c.name}* — ${c.description}`).join("\n")}`;
          const buttons = pageButtons(
            `menu category ${plugin.id}`,
            page,
            pages,
          );
          if (!buttons.length) buttons.push(...navigation);
          return interactive
            ? pictured(text, {
                listTitle: "Choose command",
                buttons,
                sections: [
                  {
                    title: "Commands",
                    rows: commands.map((c) => ({
                      text: c.name,
                      command: `menu ${c.name}`,
                    })),
                  },
                ],
              })
            : reply(`${text}\n${prefix}menu category ${plugin.id} [page]`);
        }
        if (args[0] && args[0] !== "page") {
          const allowed = getPlugins()
            .map((p) => ({ ...p, commands: p.commands.filter(permitted) }))
            .filter((p) => p.commands.length);
          // `menu command pokemon` always means the command.
          const forced = args[0] === "command" && args[1];
          // A category name may have several words and end in a page number.
          const paged = args.length > 1 && /^\d+$/.test(args.at(-1));
          const wantedPage = paged ? args.at(-1) : undefined;
          const query = (paged ? args.slice(0, -1) : args).join(" ");
          const category =
            !forced && !query.startsWith(prefix)
              ? findCategory(allowed, query)
              : null;
          const isCommand = findCommand(allowed, query, prefix);
          if (category && (category.match === "id" || !isCommand)) {
            const { id } = category.plugin;
            const commands =
              plugins.find((plugin) => plugin.id === id)?.commands ?? [];
            if (!commands.length)
              return reply(
                category.plugin.commands.some((item) => item.groupOnly) &&
                  !isGroup
                  ? `👥 ${titleOf(id)} commands work in groups. Send ${prefix}menu ${args[0]} in a group where Nayra is a member.`
                  : `${titleOf(id)} commands aren't set up on this bot.`,
              );
            const pages = categoryPages(commands, prefix);
            const page = requestedPage(wantedPage, pages.length, menuButton);
            if (!Number.isSafeInteger(page) || page < 1 || page > pages.length)
              return reply(
                `Choose a page from 1 to ${pages.length}, for example ${prefix}menu ${id} 1.`,
              );
            const [icon] = SECTIONS[id] ?? ["📌"];
            const text = [
              `${icon} *${titleOf(id)}* · ${commands.length} ${commands.length === 1 ? "command" : "commands"}${pages.length > 1 ? ` · page ${page}/${pages.length}` : ""}`,
              id === "pokemon" &&
                page === 1 &&
                `🌱 *New here?* Pick your first Pokémon with \`${prefix}startjourney\`. After that, \`${prefix}pokemon\` always tells you your next step.`,
              pages[page - 1],
              `💡 ${prefix}menu <command> for details${isCommand ? ` · ${prefix}menu command ${query} for the ${prefix}${query} command itself` : ""}`,
            ]
              .filter(Boolean)
              .join("\n\n");
            const buttons = pageButtons(`menu ${id}`, page, pages.length);
            buttons.push({
              text: "All categories",
              command: "menu categories",
            });
            return pictured(text, { buttons });
          }
          // `menu pokemon battle` means the battle command.
          const inside =
            args[1] &&
            findCategory(allowed, args[0]) &&
            findCommand(allowed, args[1], prefix) &&
            args[1];
          const text = describe(
            allowed,
            forced || inside || args[0],
            prefix,
            available,
          );
          return pictured(text, { buttons: navigation });
        }
        const caption = renderMenu(plugins, {
          prefix,
          senderName,
          limit: interactive ? 16_000 : 3800,
        });
        const thumbnail = await loadBanner(menuMedia, log);
        if (interactive) {
          return interactive({
            text: caption,
            public: true,
            fallbackText: `Git Repo: ${prefix}repo\nBot status: ${prefix}alive`,
            image: thumbnail?.type === "image" ? thumbnail.data : undefined,
            video: thumbnail?.type === "video" ? thumbnail.data : undefined,
            buttons: [
              { text: "Git Repo", command: "repo" },
              { text: "Bot status", command: "alive" },
            ],
          });
        }
        if (thumbnail) return sendFile({ ...thumbnail, caption });
        return reply(caption);
      }
    }
  },
};
