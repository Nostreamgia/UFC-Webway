import { chatbotStyles } from "../../src/core/chatbot.js";
import { tag } from "../../src/core/jid.js";
import { MODS_ONLY } from "../../src/core/moderation.js";
import { panel, row } from "../../src/economy/format.js";

const MODS_PER_PAGE = 60;

function page(
  rows,
  requested,
  title,
  prefix,
  command,
  format = (line) => line,
) {
  const count = Math.max(1, Math.ceil(rows.length / 60));
  const number = requested === undefined ? 1 : Number(requested);
  if (!Number.isSafeInteger(number) || number < 1 || number > count)
    return `Use ${prefix}${command} with a page from 1 to ${count}.`;
  return `${title}\n\n${
    rows
      .slice((number - 1) * 60, number * 60)
      .map(format)
      .join("\n") || "✅ Nobody is banned."
  }${count > 1 ? `\n\n_Page ${number}/${count}_` : ""}`;
}

export default {
  name: "moderator",
  commands: [
    {
      name: "addmod",
      aliases: ["setmod"],
      description: "Add one of Nayra's mods. Mods can use every command",
      moderatorOnly: true,
    },
    {
      name: "delmod",
      aliases: ["removemod"],
      description: "Remove one of Nayra's mods",
      moderatorOnly: true,
    },
    {
      name: "mods",
      aliases: ["modlist", "owner", "owners"],
      description: "List Nayra's mods",
    },
    {
      name: "ban",
      aliases: ["banuser"],
      description: "Block a user from bot commands",
      moderatorOnly: true,
    },
    {
      name: "unban",
      aliases: ["unbanuser"],
      description: "Restore a user's bot access",
      moderatorOnly: true,
    },
    {
      name: "banlist",
      aliases: ["listbans"],
      description: "List banned users and groups",
      moderatorOnly: true,
    },
    {
      name: "bangroup",
      aliases: ["bangc"],
      description: "Disable public commands in a group",
      moderatorOnly: true,
    },
    {
      name: "unbangroup",
      aliases: ["unbangc"],
      description: "Restore bot commands in a group",
      moderatorOnly: true,
    },
    {
      name: "mode",
      aliases: ["setbotmode"],
      description: "Set public, private, or self mode",
      moderatorOnly: true,
    },
    {
      name: "getcmd",
      aliases: ["getplugin", "cmdfile"],
      description:
        "Download an installed command's plugin file in a private chat",
      moderatorOnly: true,
    },
    {
      name: "pm",
      aliases: ["pmbot", "pmusage"],
      description: "Enable or disable PM commands",
      moderatorOnly: true,
    },
    {
      name: "join",
      description: "Join a WhatsApp group through its invite link",
      moderatorOnly: true,
    },
    {
      name: "block",
      description: "Block a WhatsApp contact from this bot account",
      moderatorOnly: true,
    },
    {
      name: "unblock",
      description: "Unblock a WhatsApp contact for this bot account",
      moderatorOnly: true,
    },
    {
      name: "broadcast",
      moderatorOnly: true,
      description:
        "Preview and send text or a captioned photo to approved groups from private chat",
    },
    {
      name: "nowa",
      moderatorOnly: true,
      description:
        "Check one international number for WhatsApp registration in a private chat",
    },
    {
      name: "getlid",
      moderatorOnly: true,
      description: "Show this account’s own WhatsApp linked ID in private chat",
    },
    {
      name: "charlist",
      aliases: ["characters"],
      description: "List Nayra’s AI response styles",
    },
    {
      name: "setchar",
      moderatorOnly: true,
      description: "Choose a configured AI response style",
    },
    {
      name: "dmchatbot",
      aliases: ["pmchatbot", "chatbotpm"],
      moderatorOnly: true,
      description: "Set the default for automatic AI replies in private chats",
    },
  ],
  async run({
    command,
    args,
    chat,
    isGroup,
    isModerator,
    prefix,
    targetIds,
    moderation,
    reply,
    commandFile,
    joinGroup,
    setContactBlocked,
    contactExists,
    linkedId,
    broadcast,
    interactive,
    photo,
    banner,
  }) {
    // Everything about the bot itself comes with Nayra's own clip.
    const pictured = async (text, options = {}) =>
      interactive
        ? interactive({ text, ...options, ...(await banner?.()) })
        : reply(text, options);
    if (!["mods", "charlist"].includes(command) && !isModerator)
      return reply(MODS_ONLY);
    switch (command) {
      case "broadcast": {
        const preview = await broadcast(args);
        return preview.buttons ? interactive(preview) : reply(preview.text);
      }
      case "nowa": {
        if (isGroup || args.length !== 1 || !/^\+?[1-9]\d{6,14}$/.test(args[0]))
          return reply(
            `In a private chat, use ${prefix}nowa <international phone number>.`,
          );
        return reply(
          (await contactExists(args[0].replace(/^\+/, "")))
            ? "WhatsApp reports that the number is registered."
            : "WhatsApp did not find a registered account for that number.",
        );
      }
      case "getlid":
        if (isGroup) return reply(`Use ${prefix}getlid in a private chat.`);
        return reply(
          linkedId
            ? `Bot linked ID · ${linkedId}`
            : "WhatsApp has not supplied a linked ID for this bot account.",
        );
      case "charlist": {
        const current = await moderation.chatbotStyle();
        return pictured(
          panel("🤖 *NAYRA'S AI STYLES*", [
            ...Object.entries(chatbotStyles).map(
              ([name, hint]) =>
                `${name === current ? "✅" : "▸"} *${name}*${name === current ? " · in use" : ""}\n      _${hint}_`,
            ),
            isModerator && `\n💡 \`${prefix}setchar <style>\``,
          ]),
        );
      }
      case "setchar":
        if (args.length !== 1 || !Object.hasOwn(chatbotStyles, args[0]))
          return reply(
            `Use ${prefix}setchar <${Object.keys(chatbotStyles).join("|")}>.`,
          );
        await moderation.setChatbotStyle(args[0]);
        return reply(`AI style changed to ${args[0]}.`);
      case "dmchatbot": {
        const mode = args[0]?.toLowerCase();
        if (args.length !== 1 || !["on", "off"].includes(mode))
          return reply(
            `Use ${prefix}pmchatbot on|off|status. Default PM replies are ${(await moderation.list()).pmChatbot ? "on" : "off"}. The PM auto-reply list and exceptions in Settings still apply.`,
          );
        await moderation.setPmChatbot(mode === "on");
        return reply(
          `Default AI replies in private chats are ${mode}. The PM auto-reply list and exceptions in Settings still apply.`,
        );
      }
      case "join": {
        const invite =
          args.length === 1 &&
          /^https:\/\/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,64})\/?(?:[?#]\S*)?$/.exec(
            args[0],
          )?.[1];
        if (!invite) return reply(`Use ${prefix}join <WhatsApp group invite>`);
        await joinGroup(invite);
        return reply("WhatsApp accepted the group invite.");
      }
      case "block":
      case "unblock":
        await setContactBlocked(await targetIds(), command === "block");
        return reply(
          command === "block"
            ? "WhatsApp contact blocked."
            : "WhatsApp contact unblocked.",
        );
      case "addmod":
      case "delmod":
      case "ban":
      case "unban": {
        const ids = await targetIds();
        const role = command === "addmod" || command === "delmod";
        const enabled = command === "addmod" || command === "ban";
        const changed = await moderation.setUser(
          role ? "moderators" : "bannedUsers",
          ids,
          enabled,
        );
        const person = tag(ids[0]);
        const mentions = [ids[0]];
        if (!role)
          return reply(
            `${person} ${changed ? "was" : "is already"} ${enabled ? "banned from bot commands" : "unbanned"}.`,
            { mentions },
          );
        if (!enabled)
          return reply(
            changed
              ? `${person} is no longer one of Nayra's mods.`
              : `${person} isn't one of Nayra's mods.`,
            { mentions },
          );
        const text = changed
          ? `🧣 ${person} is now one of Nayra's mods.`
          : `${person} is already one of Nayra's mods.`;
        const image = changed && (await photo?.(ids[0]));
        return image && interactive
          ? interactive({ text, mentions, image })
          : reply(text, { mentions });
      }
      case "mods": {
        const { mods } = await moderation.list();
        const pages = Math.max(1, Math.ceil(mods.length / MODS_PER_PAGE));
        const number = args[0] === undefined ? 1 : Number(args[0]);
        if (!Number.isSafeInteger(number) || number < 1 || number > pages)
          return reply(`Use ${prefix}mods with a page from 1 to ${pages}.`);
        const mentions = mods.slice(
          (number - 1) * MODS_PER_PAGE,
          number * MODS_PER_PAGE,
        );
        const text = [
          "🧣 *Nayra Mods* 🧣",
          "",
          ...mentions.map((id) => `〄 ${tag(id)}`),
          "",
          ...(pages > 1 ? [`Page ${number}/${pages}`, ""] : []),
          "📛 *Please don't spam them, or you may be blocked.*",
          `🎀 For any help, send *${prefix}support*.`,
          "💫 Thanks for using *Nayra*.",
        ].join("\n");
        return pictured(text, { mentions });
      }
      case "banlist": {
        const settings = await moderation.list();
        const mentions = [];
        const text = page(
          [...settings.bannedUsers, ...settings.bannedGroups],
          args[0],
          "🚫 *BANNED FROM NAYRA*",
          prefix,
          command,
          (id) => {
            // Groups can't be tagged, and unbangroup needs their ID.
            if (id.endsWith("@g.us"))
              return id === chat ? "👥 This group" : `👥 ${id}`;
            mentions.push(id);
            return `👤 ${tag(id)}`;
          },
        );
        return pictured(text, { mentions });
      }
      case "bangroup":
      case "unbangroup": {
        if (args.length > 1) return reply(`Use ${prefix}${command} [group-id]`);
        const id = args[0] ?? (isGroup ? chat : "");
        const enabled = command === "bangroup";
        await moderation.setGroup(id, enabled);
        return reply(
          `Bot commands ${enabled ? "disabled" : "enabled"} for ${id === chat ? "this group" : id}. Nayra's mods can still use them.`,
        );
      }
      case "mode": {
        if (!args[0]) {
          const { mode } = await moderation.list();
          return pictured(
            panel("🌐 *BOT MODE*", [
              ...Object.entries({
                public: "Everyone can use public commands",
                private: "Only Nayra's mods can use commands",
                self: "Only the linked account can use commands",
              }).map(
                ([name, about]) =>
                  `${name === mode ? "🟢" : "⚪"} *${name}* · ${about}`,
              ),
              `\n💡 \`${prefix}mode public|private|self\``,
            ]),
          );
        }
        if (args.length !== 1)
          return reply(`Use ${prefix}mode public|private|self`);
        await moderation.setMode(args[0].toLowerCase());
        return reply(
          `Mode: ${args[0].toLowerCase()}. ${args[0].toLowerCase() === "self" ? "Only commands sent by the linked bot account are accepted." : args[0].toLowerCase() === "private" ? "Only Nayra's mods can use commands." : "Everyone can use public commands."}`,
        );
      }
      case "getcmd":
        if (!args[0] || args.length !== 1)
          return reply(`Use ${prefix}getcmd <command>`);
        return commandFile(args[0]);
      case "pm":
        if (!args.length)
          return pictured(
            panel("💬 *PRIVATE CHAT COMMANDS*", [
              row(
                "🚦",
                "Now",
                (await moderation.list()).pmEnabled ? "🟢 on" : "⚪ off",
              ),
              `💡 \`${prefix}pm on|off\``,
            ]),
          );
        if (args.length !== 1 || !/^(on|off)$/i.test(args[0]))
          return reply(`Use ${prefix}pm on|off`);
        await moderation.setPm(args[0].toLowerCase() === "on");
        return reply(
          `PM commands: ${args[0].toLowerCase()}. Nayra's mods can still use them.`,
        );
    }
  },
};
