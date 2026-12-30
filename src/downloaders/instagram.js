import { CommandError } from "../core/moderation.js";
import { BoundedCache } from "../core/cache.js";
import { downloadBytes } from "../plugins/download.js";
import { fetchItem } from "./post-media.js";
import { metaPost } from "./sites.js";

const unavailable = () =>
  new CommandError(
    "No downloadable public Instagram media was found. The post may be private, deleted or temporarily unavailable.",
  );

function instagramUrl(input) {
  if (input.length > 2048) throw new Error("Invalid input");
  const url = new URL(input);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !["instagram.com", "www.instagram.com", "m.instagram.com"].includes(
      url.hostname,
    )
  )
    throw new Error("Invalid Instagram host");
  const match =
    /^\/(?:[A-Za-z0-9._]{1,30}\/)?(p|reel|reels|tv)\/([\w-]{1,64})\/?$/.exec(
      url.pathname,
    );
  if (!match) throw new Error("Invalid Instagram post URL");
  return `https://www.instagram.com/${match[1] === "reels" ? "reel" : match[1]}/${match[2]}/`;
}

function findInstagramUrl(input) {
  for (const match of input.matchAll(/https?:\/\/[^\s<>]+/gi)) {
    const raw = match[0];
    try {
      return {
        source: instagramUrl(raw.replace(/[)\],.!]+$/, "")),
        raw,
        tail: input.slice(match.index + raw.length).trim(),
      };
    } catch {}
  }
  return null;
}

export class InstagramDownloads {
  constructor({ read = downloadBytes, open = metaPost, now = Date.now } = {}) {
    this.read = read;
    this.open = open;
    this.posts = new BoundedCache(8, 120_000, now);
    this.busy = false;
  }
  async items(source, signal) {
    const cached = this.posts.get(source);
    if (cached) return cached;
    const { items } = await this.open(
      source,
      new URL(source).pathname.split("/")[2],
      { name: "Instagram", hosts: ["instagram.com"], signal },
    );
    signal.throwIfAborted();
    if (!items.length) throw unavailable();
    return this.posts.set(source, items);
  }
  async handle(context) {
    const { args, quoted, prefix, signal, tempFile } = context;
    signal.throwIfAborted();
    let found;
    const input = (args.length ? args.join(" ") : (quoted?.text ?? "")).trim();
    if (input.length <= 4000) found = findInstagramUrl(input);
    if (!found)
      throw new CommandError(
        `Use ${prefix}igdl <Instagram post or reel URL> [item number], or reply to an Instagram link.`,
      );
    const { source, raw, tail } = found;
    const directItem = args.length === 2 && args[0] === raw;
    const page =
      directItem || /^#?\d+$/.test(tail) ? Number(tail.replace(/^#/, "")) : 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > 20)
      throw new CommandError("Choose an Instagram item number from 1 to 20.");
    if (this.busy)
      throw new CommandError(
        "Another Instagram request is running for this bot. Try again shortly.",
      );
    this.busy = true;
    try {
      let items, file;
      try {
        const deadline = AbortSignal.any([
          signal,
          AbortSignal.timeout(3 * 60_000),
        ]);
        items = await this.items(source, deadline);
        if (page > items.length)
          throw new CommandError(
            `This Instagram post has ${items.length} item(s). Choose a number from 1 to ${items.length}.`,
          );
        file = await fetchItem(
          items[page - 1],
          { name: "Instagram" },
          { read: this.read, signal: deadline, tempFile, log: context.log },
        );
        deadline.throwIfAborted();
      } catch (error) {
        this.posts.del(source);
        signal.throwIfAborted();
        if (error.name === "CommandError") throw error;
        context.log.warn({ err: error }, "instagram_download_failed");
        throw unavailable();
      }
      signal.throwIfAborted();
      const { extension, ...media } = file;
      await context.sendFile({
        ...media,
        fileName: `Nayra-Instagram-${page}.${extension}`,
        caption: `Nayra · Instagram${items.length > 1 ? ` · Item ${page}/${items.length}` : ""}\n${source}`,
      });
      if (items.length > 1) {
        signal.throwIfAborted();
        await context.interactive({
          text: `*Nayra · Instagram*\nItem ${page}/${items.length}\nBrowse this post's images and videos.`,
          public: true,
          buttons: [
            {
              text: "Previous",
              command: `igdl ${source} ${page === 1 ? items.length : page - 1}`,
            },
            {
              text: "Next",
              command: `igdl ${source} ${page === items.length ? 1 : page + 1}`,
            },
          ],
        });
      }
    } finally {
      this.busy = false;
    }
  }
  prune() {
    this.posts.prune();
  }
  clear() {
    this.posts.clear();
  }
}
