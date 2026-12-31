// UFC Atomic goofy games. Goes in src/economy/. Uses the existing wallet.
import { readFileSync, existsSync } from "node:fs";
import { EconomyGame, accountKey } from "./game.js";
import { money, panel, tips } from "./format.js";
import { CommandError } from "../core/moderation.js";

const fail = (m) => { throw new CommandError(m); };
const MIN = 60_000;
const TRINKETS = [["Cursed Spoon", 40], ["Left Sock", 25], ["Expired Coupon", 15],
  ["Suspicious Rock", 10], ["Golden Slipper", 7], ["Crown of Lag", 3]];
const PETS = { pigeon: "🐦 Tax Pigeon", goose: "🪿 Landlord Goose", otter: "🦦 Soggy Otter",
  gremlin: "👺 Microwave Gremlin", capybara: "🦫 Unbothered Capybara" };
const PLACES = { fridge: "behind last month’s biryani", bin: "under a very judgemental banana peel",
  sofa: "between the sofa cushions of destiny", bag: "in your friend’s bag. They saw nothing" };
const MEMES = ["cat", "exam", "gym", "cricket"];
const SCENES = [
  ["A goose blocks the road and demands a toll.", "Pay respect", "Fight it"],
  ["A vending machine whispers your name.", "Shake it", "Whisper back"],
  ["A man offers you a ‘limited edition’ brick.", "Buy the hype", "Walk away"],
];
const NAMES = ["beg", "rummage", "scheme", "postmeme", "escapade", "goober", "heist", "trinkets"];

function setCooldown(p, key, ms, now) {
  const left = (p.cooldowns[key] ?? 0) + ms - now;
  if (left > 0) fail(`Chill. Try again in ${Math.ceil(left / MIN)} min.`);
  p.cooldowns[key] = now;
}
const weekend = (now) => [0, 6].includes(new Date(now).getUTCDay());
function pay(game, p, n, now) {
  const total = weekend(now) ? Math.floor(n * 1.5) : n;
  game.reward(p, total);
  return `+${money(total)}${weekend(now) ? " (weekend bonus)" : ""}`;
}
function drop(game, p, chance) {
  if (game.roll(100) >= chance) return "";
  let r = game.roll(100);
  const [name] = TRINKETS.find(([, weight]) => (r -= weight) < 0) ?? TRINKETS[0];
  p.stash ??= {};
  p.stash[name] = (p.stash[name] ?? 0) + 1;
  return `\n🎁 You also found: *${name}*`;
}

async function play(game, tx, p, c) {
  const [a, ...rest] = c.args, now = c.now, prefix = c.prefix ?? "-";
  const title = (t, ...lines) => panel(`🤪 *${t}*`, lines);
  switch (c.command) {
    case "beg": {
      setCooldown(p, "beg", MIN, now);
      if (game.roll(100) < 30)
        return title("BEGGING", ["A stranger gave you life advice instead. It was bad.",
          "An aunty asked about your marks and left.", "A pigeon stared. Nothing else."][game.roll(3)]);
      return title("BEGGING", `A stranger pities you. ${pay(game, p, 40 + game.roll(120), now)}` + drop(game, p, 8));
    }
    case "rummage": {
      if (!Object.hasOwn(PLACES, a ?? "")) return title("RUMMAGE", "Where are we digging?", tips(prefix, "rummage fridge"));
      setCooldown(p, "rummage", 2 * MIN, now);
      return title("RUMMAGE", `You looked ${PLACES[a]}.`, pay(game, p, 60 + game.roll(200), now) + drop(game, p, 20));
    }
    case "scheme": {
      setCooldown(p, "scheme", 5 * MIN, now);
      const idea = ["selling bottled WiFi", "renting out your shadow", "a subscription box of air"][game.roll(3)];
      if (game.roll(100) < 45) return title("SCHEME", `Your plan: ${idea}.`, `Somehow it worked. ${pay(game, p, 300 + game.roll(500), now)}`);
      const loss = Math.min(p.wallet, 50 + game.roll(150));
      p.wallet -= loss;
      return title("SCHEME", `Your plan: ${idea}.`, `Total flop. −${money(loss)}. Entrepreneur of the year.`);
    }
    case "postmeme": {
      if (!MEMES.includes(a)) return title("POST A MEME", "Pick your weapon.", tips(prefix, "postmeme cat"));
      setCooldown(p, "postmeme", 3 * MIN, now);
      if (game.roll(100) < 35) return title("FLOPPED", `Your ${a} meme got 2 likes. One was you.`);
      return title("VIRAL", `Your ${a} meme blew up. ${pay(game, p, 100 + game.roll(300), now)}` + drop(game, p, 10));
    }
    case "escapade": {
      if (p.escapade !== undefined && ["1", "2"].includes(a)) {
        const [text] = SCENES[p.escapade];
        delete p.escapade;
        return game.roll(100) < 60
          ? title("YOU SURVIVED", text, pay(game, p, 150 + game.roll(350), now) + drop(game, p, 30))
          : title("WELL THEN", text, "That was the wrong choice. You leave with nothing but the story.");
      }
      if (p.escapade === undefined) {
        setCooldown(p, "escapade", 10 * MIN, now);
        p.escapade = game.roll(SCENES.length);
      }
      const [text, one, two] = SCENES[p.escapade];
      return title("ESCAPADE", text, `1. ${one}`, `2. ${two}`, tips(prefix, "escapade 1", "escapade 2"));
    }
    case "goober": {
      if (a === "adopt") {
        if (p.goober) fail("You already have a goober. It is offended.");
        if (!Object.hasOwn(PETS, rest[0] ?? "")) return title("ADOPT", `Choose: ${Object.keys(PETS).join(", ")}`, tips(prefix, "goober adopt goose"));
        if (p.wallet < 500) fail(`Adoption costs ${money(500)}.`);
        p.wallet -= 500;
        p.goober = { kind: rest[0], fed: now };
        return title("NEW FRIEND", `${PETS[rest[0]]} has moved in and will not pay rent.`);
      }
      if (!p.goober) return title("GOOBERS", `No pet yet. They cost ${money(500)}.`, tips(prefix, "goober adopt goose"));
      const pet = PETS[p.goober.kind];
      const art = `assets/pets/${p.goober.kind}.jpg`;
      if (existsSync(art)) c.cardArt = readFileSync(art);
      if (a === "feed") {
        if (p.wallet < 50) fail(`Food costs ${money(50)}.`);
        setCooldown(p, "gooberfeed", 60 * MIN, now);
        p.wallet -= 50;
        p.goober.fed = now;
        return title("FED", `${pet} ate loudly.`);
      }
      const hungry = now - p.goober.fed > 24 * 60 * MIN;
      if (a === "walk") {
        if (hungry) fail("Your goober is too hungry to move. Feed it.");
        setCooldown(p, "gooberwalk", 30 * MIN, now);
        return title("WALKIES", `${pet} came back with ${pay(game, p, 80 + game.roll(220), now)}` + drop(game, p, 25));
      }
      return title("YOUR GOOBER", pet, hungry ? "Status: starving and dramatic" : "Status: fine", tips(prefix, "goober feed", "goober walk"));
    }
    case "heist": {
      if (!c.isGroup) fail("Heists need a group.");
      const key = `heist:${c.chat}`;
      let crew = await tx.get(key);
      if (crew && crew.until <= now) crew = null;
      if (a === "go") {
        if (!crew || crew.members[0] !== c.actor) fail("Only the heist leader can go.");
        if (crew.members.length < 2) fail("Get at least one more person: heist join");
        const won = game.roll(100) < 25 + 10 * crew.members.length;
        const share = 300 + game.roll(400);
        if (won) for (const actor of crew.members) {
          const mate = actor === c.actor ? p : await game.account(tx, actor, now);
          game.reward(mate, share);
          if (mate !== p) tx.set(accountKey(actor), mate);
        }
        tx.set(key, null);
        return title(won ? "VAULT CRACKED" : "CAUGHT", won
          ? `Everyone in the crew of ${crew.members.length} gets ${money(share)}.`
          : "Someone sneezed. The whole crew ran away with nothing.");
      }
      if (a === "join") {
        if (!crew) fail("No heist is open. Start one with heist.");
        if (crew.members.includes(c.actor) || crew.members.length >= 5) fail("You’re already in, or the crew is full.");
        setCooldown(p, "heist", 10 * MIN, now);
        crew.members.push(c.actor);
      } else {
        if (crew) fail("A crew is already forming. Use heist join.");
        setCooldown(p, "heist", 10 * MIN, now);
        crew = { members: [c.actor], until: now + 5 * MIN };
      }
      tx.set(key, crew);
      return title("HEIST CREW", `${crew.members.length}/5 ready.`, tips(prefix, "heist join", "heist go"));
    }
    case "trinkets": {
      if (a === "top") {
        const top = [];
        let after = "", rows;
        do {
          rows = await tx.page(after);
          for (const { key, value } of rows) {
            after = key;
            const n = Object.values(value?.stash ?? {}).reduce((s, x) => s + x, 0);
            if (n && !value.profilePrivate) top.push([value.name || "A player", n]);
          }
        } while (rows.length === 100);
        top.sort((x, y) => y[1] - x[1]);
        return title("TOP HOARDERS", ...(top.length ? top.slice(0, 10).map(([name, n], i) => `${i + 1}. ${name}: ${n}`) : ["Nobody yet."]));
      }
      if (a === "give") {
        const wanted = rest.filter((w) => !w.startsWith("@")).join(" ").toLowerCase();
        const name = TRINKETS.find(([n]) => n.toLowerCase() === wanted)?.[0];
        if (!name || !p.stash?.[name]) fail("You don’t have that trinket.");
        const to = await game.target(tx, c);
        to.p.stash ??= {};
        to.p.stash[name] = (to.p.stash[name] ?? 0) + 1;
        if (!--p.stash[name]) delete p.stash[name];
        tx.set(to.key, to.p);
        return title("GIFTED", `${name} has a new owner.`);
      }
      const mine = Object.entries(p.stash ?? {}).map(([n, x]) => `${n} ×${x}`);
      return title("YOUR TRINKETS", ...(mine.length ? mine : ["Nothing. Go rummage."]), tips(prefix, "trinkets top"));
    }
  }
}

const command = EconomyGame.prototype.command;
EconomyGame.prototype.command = function (tx, p, c) {
  return NAMES.includes(c.command) ? play(this, tx, p, c) : command.call(this, tx, p, c);
};

const controls = EconomyGame.prototype.controls;
EconomyGame.prototype.controls = function (p, c) {
  const menu = {
    rummage: Object.keys(PLACES).map((x) => [x, `rummage ${x}`]),
    postmeme: MEMES.map((x) => [x, `postmeme ${x}`]),
    escapade: p.escapade === undefined ? [["Again", "escapade"]] : [["Choice 1", "escapade 1"], ["Choice 2", "escapade 2"]],
    goober: p.goober ? [["Feed", "goober feed"], ["Walk", "goober walk"]] : Object.keys(PETS).map((x) => [x, `goober adopt ${x}`]),
    heist: [["Join", "heist join"], ["Go!", "heist go"]],
  }[c.command];
  if (!NAMES.includes(c.command)) return controls.call(this, p, c);
  return menu && !(c.args.length && ["rummage", "postmeme"].includes(c.command))
    ? { buttons: menu.slice(0, 5).map(([text, cmd]) => ({ text, command: cmd })) }
    : {};
};
