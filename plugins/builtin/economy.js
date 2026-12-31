// The clip that goes with each command when it has no picture of its own.
const SCENES = Object.fromEntries(
  Object.entries({
    economy:
      "economy wallet bank deposit withdraw bonus daily weekly monthly streak give interest bankupgrade loan loaninfo loanpay civilscore transactions sell referral claimrewards modsc modncr",
    shop: "store shop buy einventory use mysterybox cstore cbuy blackmarket eventshop t6shop mazokushop market",
    trophy:
      "leaderboard streaktop achtop casinotop quiztop scouttop achievements weeklychallenge exp profile",
    mine: "mine work",
    fishing: "fishing",
    hunt: "hunt",
    clock: "cooldowns",
    shield: "robmode rob",
    casino:
      "coinflip gamble slot roulette poker scratchcard lottery casinostats",
    football: "football",
    quiz: "quiz thiefhunt murdercase guess",
    games: "jackpotrace squid ms maze reveal glassbridge memorygame",
    guild: "guildcreate guildjoin guildleave guildinfo guilddonate guildtop",
    love: "adopt companion feedpet playpet haigusha dating dateactivity relationstatus marry breakup divorce lovestory",
  }).flatMap(([scene, names]) => names.split(" ").map((name) => [name, scene])),
);
// The next move of a game that is already open stays a quick text reply.
const MOVES = {
  work: /^answer$/,
  fishing: /^(?:pull|reel|slack)$/,
  poker: /^reveal$/,
  quiz: /^answer$/,
  maze: /^(?:up|down|left|right)$/,
  ms: /^(?:reveal|flag)$/,
  glassbridge: /^(?:left|right)$/,
  memorygame: /^flip$/,
  jackpotrace: /^(?:join|answer)$/,
  squid: /^(?:join|answer)$/,
};
const sceneFor = ({ command, args }, text) =>
  // Screens have a title; short confirmations and hints don't.
  /^\S+ \*/u.test(text) && !MOVES[command]?.test(args?.[0]?.toLowerCase() ?? "")
    ? (SCENES[command] ?? "cards")
    : null;

export async function runEconomy(context) {
  let upload;
  const deckBackground =
    context.command === "deck" &&
    context.args?.[0]?.toLowerCase() === "--setpp";
  const profileIcon =
    context.command === "seticon" ||
    (context.command === "setprofile" && context.args?.[0] === "--photo");
  if (context.command === "uploadcard" || deckBackground || profileIcon) {
    const file = await context.media();
    if (file?.kind !== "image")
      return context.reply(
        profileIcon
          ? "Send or reply to an image to save it as your player profile icon."
          : deckBackground
            ? `Send or reply to an image with ${context.prefix}deck --setpp.`
            : `Send or reply to an image with ${context.prefix}uploadcard <title>. Submit only images you can share.`,
      );
    try {
      const { default: sharp } = await import("sharp");
      upload = await sharp(file.data, { limitInputPixels: 100_000_000 })
        .rotate()
        .resize(480, 640, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 63 })
        .toBuffer();
    } catch (err) {
      context.signal.throwIfAborted();
      context.log.warn({ err }, "custom_card_image_failed");
      return context.reply(
        "The image could not be read. Try using a smaller JPEG or PNG.",
      );
    }
  }
  const result = await context.economy(upload);
  // Players without a profile icon of their own are shown with their WhatsApp
  // photo.
  if (context.command === "profile" && !result.image)
    result.image = await context.photo?.(
      context.mentions?.[0] ?? context.quoted?.sender ?? context.sender,
    );
  if (context.show && !result.carousel) {
    const { text, ...options } = result;
    return context.show(sceneFor(context, text), text, options);
  }
  if (
    context.interactive &&
    (result.buttons?.length || result.sections?.length)
  )
    return context.interactive(result);
  if (result.image)
    return context.sendFile({
      type: "image",
      data: result.image,
      mimetype: "image/jpeg",
      caption: result.text,
      mentions: result.mentions,
    });
  return context.reply(result.text, { mentions: result.mentions });
}

// The store hub: every shop, what it sells, and how to buy there.
const STORES = [
  [
    "💠",
    "Economy shop",
    "shop",
    "buy <item>",
    "Tools, bait, shields and mystery boxes",
  ],
  [
    "🏪",
    "Player market",
    "market",
    "buycard <number>",
    "Cards other players are selling",
  ],
  [
    "🖼️",
    "Community cards",
    "cstore",
    "cbuy <number>",
    "Approved player-made cards",
  ],
  [
    "🗓️",
    "Event shop",
    "eventshop",
    "eventbuy <number>",
    "This week's collectible cards",
  ],
  ["🃏", "Mazoku UR shop", "t6shop", "mazokubuy <number>", "Rotating UR cards"],
  [
    "✨",
    "Mazoku Special shop",
    "mazokushop",
    "mazokubuy <number>",
    "Rotating Special cards",
  ],
  [
    "🐾",
    "PokéMart",
    "pokemart",
    "pokemart item <name>",
    "Poké Balls, potions and items (NC)",
  ],
];

function storeHub({ prefix, isModerator, interactive, show, reply }) {
  const stores = isModerator
    ? [
        ...STORES,
        [
          "🕶️",
          "Black market",
          "blackmarket",
          "blackmarket buy <number>",
          "Rare cards (mods only)",
        ],
      ]
    : STORES;
  const text = [
    "🛍️ *STORES*\n_Open a shop to see today's stock and prices._",
    ...stores.map(
      ([icon, name, open, buy, about]) =>
        `${icon} *${name}* · \`${prefix}${open}\`\n     ${about}\n     Buy: \`${prefix}${buy}\``,
    ),
  ].join("\n\n");
  const list = {
    listTitle: "Open a shop",
    compactList: true,
    sections: [
      {
        title: "Stores",
        rows: stores.map(([icon, name, open]) => ({
          text: `${icon} ${name}`,
          command: open,
        })),
      },
    ],
  };
  if (show) return show("shop", text, list);
  return interactive ? interactive({ text, ...list }) : reply(text);
}

export default {
  name: "economy",
  version: "1.1.0",
  commands: [
    {
      name: "economy",
      aliases: ["eco", "ehelp"],
      description: "NCR economy guide; economy odds or economy stats",
    },
    {
      name: "store",
      aliases: ["stores", "shops"],
      description: "Every shop in one place: items, cards and Pokémon gear",
    },
    {
      name: "wallet",
      aliases: ["balance", "bal", "sc", "credits"],
      description: "Your NCR wallet, savings, debt and net wealth",
    },
    {
      name: "bank",
      description: "Bank capacity, locked collateral and available savings",
    },
    {
      name: "deposit",
      usage: "<amount|all|half>",
      see: "bank",
      aliases: ["dep"],
      description: "Deposit NCR: deposit <amount|all|half>",
    },
    {
      name: "withdraw",
      usage: "<amount|all|half>",
      see: "bank",
      aliases: ["wd"],
      description: "Withdraw unlocked savings: withdraw <amount|all|half>",
    },
    {
      name: "bonus",
      description: "Claim your one-time 2,500 NCR welcome bonus",
    },
    {
      name: "daily",
      description:
        "Daily NCR reward with persisted streak and weekly milestones",
    },
    { name: "weekly", description: "Claim 8,000 NCR every seven days" },
    { name: "monthly", description: "Claim 30,000 NCR every thirty days" },
    {
      name: "streak",
      aliases: ["mystreak"],
      description: "Your current and best daily reward streak",
    },
    {
      name: "streaktop",
      aliases: ["topstreak"],
      description: "Top ten saved daily streaks",
    },
    {
      name: "work",
      description:
        "Five-question paid shift: work [job], work jobs, work cancel",
    },
    {
      name: "fishing",
      aliases: ["fish"],
      description:
        "Saved turn-based fishing: pull, reel or slack; fishing cancel",
    },
    {
      name: "mine",
      aliases: ["mining"],
      description: "Gather ore and occasional gems every five minutes",
    },
    { name: "hunt", description: "Gather forest resources every ten minutes" },
    {
      name: "give",
      usage: "<amount> @player, or reply to them with an amount",
      see: "wallet",
      aliases: ["pay", "transfer", "donate", "send"],
      description: "Atomic NCR transfer: give <amount> @user, or reply",
    },
    {
      name: "interest",
      aliases: ["bankinterest"],
      description: "Claim time-weighted bank interest, up to 500 NCR per 24h",
    },
    {
      name: "bankupgrade",
      description: "Preview an upgrade; bankupgrade confirm buys more capacity",
    },
    {
      name: "loan",
      aliases: ["borrow"],
      description:
        "Secured NCR loan: loan <amount>; 2× bank collateral required",
    },
    {
      name: "loaninfo",
      aliases: ["myloans", "debt"],
      description: "Loan balance, due time and collateral",
    },
    {
      name: "loanpay",
      aliases: ["repay"],
      description: "Repay from wallet: loanpay <amount|all>",
    },
    {
      name: "civilscore",
      aliases: ["creditscore", "cscore"],
      description: "Your game credit score and loan tiers",
    },
    {
      name: "shop",
      aliases: ["eshop"],
      description:
        "Economy tools, bait, shields and mystery boxes with exact prices",
    },
    {
      name: "buy",
      usage: "<item> [quantity]",
      see: "shop",
      aliases: ["ebuy"],
      description: "Buy economy items: buy <item> [quantity]",
    },
    {
      name: "sell",
      usage: "<item|all> [quantity]",
      see: "einventory",
      description: "Sell resources: sell <item|all> [quantity|all]",
    },
    {
      name: "einventory",
      aliases: ["inv"],
      description: "Economy resources, equipped tools and shield status",
    },
    {
      name: "use",
      aliases: ["euse"],
      description:
        "Use shield or an owned mysterybox; tools equip automatically",
    },
    {
      name: "mysterybox",
      aliases: ["mbox"],
      description:
        "Open an owned box, or use mysterybox buy to spend 1,000 NCR on one",
    },
    {
      name: "cooldowns",
      aliases: ["ecooldowns"],
      description:
        "See persisted readiness for earning, gathering, loans and casino games",
    },
    {
      name: "leaderboard",
      aliases: ["lb", "rich", "richlist"],
      description: "Top ten economy accounts by assets minus debt",
    },
    {
      name: "robmode",
      description: "Opt in/out of wallet robbery PvP: robmode on|off",
    },
    {
      name: "rob",
      groupOnly: true,
      description: "Opt-in robbery game: rob @user; bank savings are protected",
    },
    {
      name: "transactions",
      aliases: ["history", "ledger"],
      description: "Your last 24 economy balance changes: transactions [page]",
    },
    {
      name: "profile",
      aliases: ["ecoprofile", "stats", "mystats", "rank"],
      description:
        "Economy level, career progress, credit score and achievements",
    },
    {
      name: "setname",
      aliases: ["name", "setusername"],
      description: "Set your player display name",
    },
    {
      name: "setprofile",
      description: "Set your player bio, status or visibility",
    },
    {
      name: "setbio",
      aliases: ["setabout"],
      description: "Set your economy profile bio",
    },
    {
      name: "seticon",
      aliases: ["setpfp"],
      description: "Save an image as your economy profile icon",
    },
    {
      name: "resetprofile",
      description:
        "Reset a profile field: resetprofile bio|name|icon|status, or all confirm",
    },
    {
      name: "resetbio",
      aliases: ["resetabout"],
      description: "Clear your economy profile bio",
    },
    {
      name: "resetusername",
      aliases: ["resetname"],
      description: "Restore your WhatsApp display name in your economy profile",
    },
    {
      name: "exp",
      aliases: ["xp"],
      description: "View your economy level and XP, or look up a public player",
    },
    {
      name: "achtop",
      description: "Rank players by claimed economy achievements",
    },
    {
      name: "modsc",
      moderatorOnly: true,
      description:
        "Adjust a player’s game credits: modsc <signed amount> @player",
    },
    {
      name: "modncr",
      moderatorOnly: true,
      description: "Add NCR to your own wallet: modncr <amount>",
    },
    {
      name: "referral",
      description: "Invite a player with a code and earn NCR together",
    },
    { name: "report", description: "Save a report for Nayra's mods" },
    {
      name: "reports",
      moderatorOnly: true,
      description: "View recent reports sent to this bot",
    },
    {
      name: "beg",
      description: "Beg for coins",
    },
    {
      name: "rummage",
      description: "Search for loot",
    },
    {
      name: "scheme",
      description: "Risky money plan",
    },
    {
      name: "postmeme",
      description: "Post a meme",
    },
    {
      name: "escapade",
      description: "Weird adventure",
    },
    {
      name: "goober",
      description: "Your goofy pet",
    },
    {
      name: "heist",
      description: "Group heist",
    },
    {
      name: "trinkets",
      description: "Your collection",
    },
    {
      name: "weeklychallenge",
      aliases: ["task", "wchallenge"],
      formerly: ["challenge"],
      description: "Track and claim your weekly economy challenge",
    },
    {
      name: "achievements",
      aliases: ["achieve"],
      description: "View goals or claim unlocked one-time NCR rewards",
    },
  ],
  async run(context) {
    if (context.command === "store") return storeHub(context);
    // "challenge @player" used to mean this weekly task; point people to the
    // games that actually take a challenge.
    if (context.command === "weeklychallenge" && context.mentions?.length) {
      const p = context.prefix;
      return context.reply(
        `To challenge a player, use ${p}chess challenge @player, ${p}ttt challenge @player, ${p}connect4 challenge @player or ${p}coinflip challenge <bet> @player.
Your weekly task is ${p}weeklychallenge.`,
      );
    }
    if (context.command === "report" && context.communityWorkflow)
      return context.reply((await context.communityWorkflow()).text);
    return runEconomy(context);
  },
};
