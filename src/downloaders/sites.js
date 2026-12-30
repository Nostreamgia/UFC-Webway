import { createDecipheriv } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { httpJson, readBody } from "../core/http.js";
import { CommandError } from "../core/moderation.js";

// How each site shows a public post. Nayra reads the site itself, so nothing
// stops working when some free download service disappears. Every reader
// returns { title, items }, and every item has one or more `urls` of the same
// media, best first. `video` marks items that must arrive as a video.
const BROWSER = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
};
// Meta's sites and Pinterest put the post itself in the page for crawlers.
const CRAWLER = {
  "User-Agent":
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Accept-Language": "en-US,en;q=0.9",
};
const PAGE_BYTES = 6_000_000;

export const hasHost = (url, hosts) =>
  hosts.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
export const missing = (name) =>
  new CommandError(
    `I couldn't find that on ${name}. It may be private, deleted or only visible after signing in.`,
  );

// Reads one page. Redirects may only lead to the site's own addresses.
async function page(source, { hosts, signal, headers = BROWSER, cookies }) {
  let url = new URL(source);
  for (let hop = 0; hop < 6; hop++) {
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.port || !hasHost(url, hosts))
      throw new Error("The link leads to another site");
    const response = await fetch(url, {
      headers: {
        ...headers,
        ...(cookies?.size
          ? { Cookie: [...cookies].map((pair) => pair.join("=")).join("; ") }
          : {}),
      },
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    });
    for (const line of cookies ? response.headers.getSetCookie() : []) {
      const [name, ...value] = line.split(";")[0].split("=");
      cookies.set(name.trim(), value.join("="));
    }
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    const text = (await readBody(response, PAGE_BYTES)).toString("utf8");
    return { url, text };
  }
  throw new Error("Too many redirects");
}
const plain = (html = "") =>
  html
    .replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) =>
      String.fromCodePoint(
        Math.min(Number.parseInt(code, hex ? 16 : 10) || 32, 0x10ffff),
      ),
    )
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const lastPart = (link) => {
  const part = new URL(link).pathname.split("/").at(-1);
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
const attribute = (tag, name) => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag ?? "")?.[1];
  return value && plain(value);
};
function* objects(value) {
  const waiting = [value];
  while (waiting.length) {
    const next = waiting.pop();
    if (!next || typeof next !== "object") continue;
    yield next;
    waiting.push(...Object.values(next).reverse());
  }
}
// The data blocks of a page that mention `text`, in page order.
function* pageData(html, text) {
  for (const [, code] of html.matchAll(
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g,
  ))
    if (code.includes(text)) {
      let data;
      try {
        data = JSON.parse(code);
      } catch {
        continue;
      }
      yield* objects(data);
    }
}

// Meta's ready-made MP4 is often small. The post also lists sharper versions
// with picture and sound apart, and this picks the best one phones play.
function separateTracks(manifest) {
  const tracks = [
    ...String(manifest ?? "").matchAll(
      /(<Representation\b[^>]*>)([\s\S]*?)<\/Representation>/g,
    ),
  ].map(([, tag, inside]) => ({
    codecs: attribute(tag, "codecs") ?? "",
    size: Math.min(attribute(tag, "width"), attribute(tag, "height")),
    long: Math.max(attribute(tag, "width"), attribute(tag, "height")),
    rate: Number(attribute(tag, "bandwidth")) || 0,
    bytes: Number(attribute(tag, "FBContentLength")) || 0,
    url: plain(/<BaseURL>([^<]+)/.exec(inside)?.[1]),
  }));
  const best = (fits) =>
    tracks
      .filter((track) => track.url && fits(track))
      .sort((a, b) => (b.size || 0) - (a.size || 0) || b.rate - a.rate)[0]?.url;
  const video = best(
    (track) =>
      /^avc1/.test(track.codecs) &&
      track.size >= 720 &&
      track.size <= 1088 &&
      track.long <= 1920 &&
      track.bytes <= 80_000_000,
  );
  // FFmpeg and older phones don't know Meta's newest sound format.
  const audio = best((track) => /^mp4a\.40\.(?:2|5|29)$/.test(track.codecs));
  const hasSound = tracks.some((track) => /^mp4a/.test(track.codecs));
  return video && (audio || !hasSound) ? { video, audio } : undefined;
}

// Instagram and Threads describe posts the same way.
export async function metaPost(source, code, { name, hosts, signal }) {
  const { text } = await page(source, { hosts, signal, headers: CRAWLER });
  let post;
  for (const item of pageData(text, code))
    if (
      item.code === code &&
      (item.carousel_media || item.image_versions2 || item.video_versions)
    ) {
      post ??= item;
      if (
        item.carousel_media?.length ||
        item.image_versions2?.candidates?.length ||
        item.video_versions?.length
      ) {
        post = item;
        break;
      }
    }
  if (!post) throw missing(name);
  const items = (post.carousel_media?.length ? post.carousel_media : [post])
    .map((media) => {
      const video = media.media_type === 2 || !!media.video_versions?.length;
      return {
        video,
        urls: (video
          ? [
              separateTracks(media.video_dash_manifest),
              media.video_versions?.[0]?.url,
            ]
          : [media.image_versions2?.candidates?.[0]?.url]
        ).filter(Boolean),
      };
    })
    .filter((item) => item.urls.length);
  return { title: post.caption?.text, items };
}

async function tiktok(url, { signal }) {
  const api = new URL("https://www.tikwm.com/api/");
  api.searchParams.set("url", url.href);
  for (let attempt = 0; ; attempt++) {
    const { code, msg, data } = await httpJson(api, {
      signal,
      timeout: 25_000,
    });
    if (code === 0 && data) {
      const media = (link) => link && new URL(link, api).href;
      return {
        title: data.title,
        items: data.images?.length
          ? data.images.map((image) => ({ urls: [media(image)] }))
          : [
              {
                video: true,
                urls: [data.play, data.hdplay, data.wmplay]
                  .filter(Boolean)
                  .map(media),
              },
            ],
      };
    }
    // It answers one question a second.
    if (attempt < 3 && /limit/i.test(msg ?? "")) {
      await delay(1_200 + attempt * 400, undefined, { signal });
      continue;
    }
    if (/limit/i.test(msg ?? ""))
      throw new CommandError("TikTok is busy right now. Try again shortly.");
    throw missing("TikTok");
  }
}

// X also keeps 4K copies, which many phones can't play.
function xLinks(item) {
  const sizes = (item.variants ?? [])
    .flatMap(({ url = "" }) => {
      const [, width, height] = /\/(\d+)x(\d+)\/[^/]+\.mp4/.exec(url) ?? [];
      return width ? [{ url, sides: [+width, +height] }] : [];
    })
    .filter(
      ({ sides }) => Math.max(...sides) <= 1920 && Math.min(...sides) <= 1088,
    )
    .sort((a, b) => b.sides[0] * b.sides[1] - a.sides[0] * a.sides[1]);
  return [...new Set([sizes[0]?.url, item.url].filter(Boolean))];
}
async function twitter(url, { signal }) {
  const id = /\/status(?:es)?\/(\d{1,20})/.exec(url.pathname)?.[1];
  if (!id) throw new CommandError("Send the link of one X post.");
  const read = (link) =>
    httpJson(link, { signal, headers: BROWSER, timeout: 20_000 });
  let title, media;
  try {
    const { tweet } = await read(`https://api.fxtwitter.com/status/${id}`);
    title = tweet.text;
    media = tweet.media?.all ?? [];
  } catch (error) {
    signal.throwIfAborted();
    if (error.status === 404) throw missing("X");
    const post = await read(`https://api.vxtwitter.com/Twitter/status/${id}`);
    title = post.text;
    media = post.media_extended ?? [];
  }
  return {
    title,
    link: `https://x.com/i/status/${id}`,
    items: media.map((item) => ({
      video: ["video", "gif"].includes(item.type),
      urls: xLinks(item),
    })),
  };
}

async function facebook(source, { hosts, signal }) {
  const { url, text } = await page(source, { hosts, signal });
  const id =
    url.searchParams.get("v") ??
    /\/(?:videos|reel)\/(?:[^/]+\/)*(\d{6,})/.exec(url.pathname)?.[1];
  const found = [];
  for (const item of pageData(text, "browser_native_")) {
    const files = item.videoDeliveryLegacyFields ?? item;
    const urls = [
      files.browser_native_hd_url,
      files.browser_native_sd_url,
    ].filter(Boolean);
    if (urls.length) found.push({ id: String(item.id ?? ""), urls });
  }
  // The page also holds suggested videos.
  const video = found.find((item) => item.id === id) ?? (!id && found[0]);
  if (!video) throw missing("Facebook");
  const title = plain(/<title>([^<]*)/.exec(text)?.[1]).split(" | ")[0];
  return {
    title: title === "Facebook" ? undefined : title,
    items: [{ video: true, urls: video.urls }],
  };
}

function threads(url, { hosts, signal }) {
  const code = /\/(?:post|t)\/([\w-]{5,20})/.exec(url.pathname)?.[1];
  if (!code) throw new CommandError("Send the link of one Threads post.");
  return metaPost(url, code, { name: "Threads", hosts, signal });
}

const pinterestData = async (resource, options, signal) => {
  const url = new URL(
    `https://www.pinterest.com/resource/${resource}Resource/get/`,
  );
  url.searchParams.set("data", JSON.stringify({ options, context: {} }));
  const result = await httpJson(url, {
    signal,
    timeout: 20_000,
    max: PAGE_BYTES,
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      "X-Pinterest-PWS-Handler": "www/search/[scope].js",
    },
  });
  return result?.resource_response?.data;
};
// Most video pins come only as a stream (.m3u8), and some also as an MP4.
const pinVideo = (videos) => {
  const links = Object.values(videos?.video_list ?? {})
    .map((video) => video?.url)
    .filter(Boolean);
  const urls = [".mp4", ".m3u8"].flatMap((kind) =>
    links.filter((link) => link.endsWith(kind)),
  );
  return urls.length ? { video: true, urls } : undefined;
};
const pinPicture = (image) => (image?.url ? { urls: [image.url] } : undefined);
const pinPages = (pin) =>
  (pin?.story_pin_data?.pages ?? []).flatMap((part) =>
    (part.blocks ?? []).map(
      (block) =>
        pinVideo(block.video) ?? pinPicture(block.image?.images?.originals),
    ),
  );
async function pinterest(source, { hosts, signal }) {
  if (typeof source === "string") {
    const data = await pinterestData(
      "BaseSearch",
      { query: source, scope: "pins", page_size: 15 },
      signal,
    );
    const pins = (data?.results ?? []).filter((pin) => pin?.images?.orig?.url);
    if (!pins.length)
      throw new CommandError(`Pinterest has no pictures for “${source}”.`);
    return {
      items: pins.slice(0, 10).map((pin) => ({
        title: pin.title,
        ...(pinVideo(pin.videos) ??
          pinPages(pin).find((item) => item?.video) ??
          pinPicture(pin.images.orig)),
      })),
    };
  }
  const pin = (url) => /\/pin\/(?:[^/]*--)?(\d{5,25})/.exec(url.pathname)?.[1];
  const id =
    pin(source) ??
    pin((await page(source, { hosts, signal, headers: CRAWLER })).url);
  if (!id) throw new CommandError("Send the link of one Pinterest pin.");
  let data;
  try {
    data = await pinterestData(
      "Pin",
      { id, field_set_key: "detailed" },
      signal,
    );
  } catch (error) {
    if (error.status === 404) throw missing("Pinterest");
    throw error;
  }
  const slides = [
    ...(data?.carousel_data?.carousel_slots ?? []).map(
      (slot) =>
        pinVideo(slot.videos) ??
        pinPicture(slot.images?.orig ?? slot.images?.["736x"]),
    ),
    ...pinPages(data),
  ].filter(Boolean);
  const items = slides.length
    ? slides
    : [pinVideo(data?.videos) ?? pinPicture(data?.images?.orig)].filter(
        Boolean,
      );
  if (!items.length) throw missing("Pinterest");
  return {
    title: data.title,
    link: `https://www.pinterest.com/pin/${id}/`,
    items,
  };
}

// Spotify's own audio is protected, so the song is looked up by its name.
async function spotify(source, { hosts, signal }) {
  if (typeof source === "string") return { song: source };
  const track = (url) =>
    /^\/(?:intl-[\w-]+\/)?track\/([A-Za-z0-9]{10,40})/.exec(url.pathname)?.[1];
  const id =
    track(source) ??
    (source.hostname === "open.spotify.com"
      ? undefined
      : track((await page(source, { hosts, signal })).url));
  if (!id)
    throw new CommandError(
      "Send the link of one Spotify song, not a playlist.",
    );
  const { text } = await page(`https://open.spotify.com/embed/track/${id}`, {
    hosts,
    signal,
  });
  for (const item of pageData(text, id))
    if (item.type === "track" && item.title) {
      const artists = (item.artists ?? []).map((artist) => artist.name);
      return { song: `${artists.slice(0, 2).join(" ")} ${item.title}`.trim() };
    }
  throw missing("Spotify");
}

async function soundcloud(source, { hosts, signal }) {
  const { text } = await page(source, { hosts, signal });
  const data = /window\.__sc_hydration = (\[[\s\S]*?\]);<\/script>/.exec(text);
  const parts = JSON.parse(data?.[1] ?? "[]");
  const part = (name) =>
    parts.find((item) => item.hydratable === name)?.data ?? undefined;
  const track = part("sound"),
    key = part("apiClient")?.id;
  if (!track || !key) {
    if (part("playlist"))
      throw new CommandError("Send the link of one track, not a playlist.");
    throw missing("SoundCloud");
  }
  if (track.policy === "BLOCK" || track.policy === "SNIP")
    throw new CommandError(
      "SoundCloud only plays this track in full for its subscribers.",
    );
  const streams = (track.media?.transcodings ?? []).filter((stream) =>
    ["progressive", "hls"].includes(stream.format?.protocol),
  );
  const stream =
    streams.find((item) => item.format.protocol === "progressive") ??
    streams.find((item) => /mp4a/.test(item.format.mime_type)) ??
    streams[0];
  if (!stream) throw missing("SoundCloud");
  const address = new URL(stream.url);
  if (!hasHost(address, hosts)) throw new Error("Unexpected stream address");
  address.searchParams.set("client_id", key);
  address.searchParams.set("track_authorization", track.track_authorization);
  const { url } = await httpJson(address, { signal, headers: BROWSER });
  return {
    title: `${track.title} · ${track.user?.username ?? "SoundCloud"}`,
    items: [
      {
        urls: [url],
        playlist: stream.format.protocol === "hls",
        name: track.title,
      },
    ],
  };
}

function videy(url) {
  const id = url.searchParams.has("id")
    ? (url.searchParams.get("id") ?? "")
    : (url.pathname.split("/").filter(Boolean).at(-1) ?? "");
  if (!/^[\w-]{4,40}$/.test(id))
    throw new CommandError("Send the link of one Videy video.");
  const mov = id.length === 9 && id.endsWith("2");
  return {
    items: [
      {
        video: true,
        urls: (mov ? ["mov", "mp4"] : ["mp4"]).map(
          (extension) => `https://cdn.videy.co/${id}.${extension}`,
        ),
      },
    ],
  };
}

async function mediafire(source, { hosts, signal }) {
  if (/^\/folder\//.test(source.pathname))
    throw new CommandError("Send the link of one file, not a folder.");
  const { text } = await page(source, { hosts, signal });
  const button = /<a[^>]*id="downloadButton"[^>]*>/.exec(text)?.[0];
  const hidden = attribute(button, "data-scrambled-url");
  const link = hidden
    ? Buffer.from(hidden, "base64").toString("utf8")
    : attribute(button, "href");
  if (!link || !/^https:/.test(link)) throw missing("MediaFire");
  const name =
    plain(/<div class="filename">([^<]*)/.exec(text)?.[1]) || lastPart(link);
  return { items: [{ urls: [link], headers: BROWSER, name }] };
}

async function sfile(source, { hosts, signal }) {
  const cookies = new Map();
  const first = await page(source, { hosts, signal, cookies });
  const button = /<a[^>]*id="download"[^>]*>/.exec(first.text)?.[0];
  const next = attribute(button, "data-dw-url");
  if (!next) throw missing("Sfile");
  // The site asks visitors to wait a few seconds.
  const wait = Number(attribute(button, "data-wait-seconds")) || 0;
  await delay(Math.min(wait, 20) * 1_000 + 200, undefined, { signal });
  const second = await page(next, {
    hosts,
    signal,
    cookies,
    headers: { ...BROWSER, Referer: first.url.href },
  });
  const link =
    /https:\\?\/\\?\/download\d*\.sfile\.(?:co|mobi)\\?\/downloadfile[^"'\s<>]+/
      .exec(second.text)?.[0]
      .replaceAll("\\/", "/");
  if (!link) throw missing("Sfile");
  return {
    items: [
      {
        urls: [plain(link)],
        headers: BROWSER,
        name: lastPart(link),
      },
    ],
  };
}

async function mega(source, { signal }) {
  const [, id, secret] =
    /^\/file\/([\w-]{8})\/?#([\w-]{43})/.exec(source.pathname + source.hash) ??
    /^\/#!([\w-]{8})!([\w-]{43})/.exec(source.pathname + source.hash) ??
    [];
  if (!id)
    throw new CommandError(
      "Send the full link of one MEGA file, with the key after the #.",
    );
  const answer = await httpJson(
    `https://g.api.mega.co.nz/cs?id=${Math.floor(Math.random() * 1e9)}`,
    {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ a: "g", g: 1, ssl: 2, p: id }]),
      timeout: 20_000,
    },
  );
  const file = Array.isArray(answer) ? answer[0] : answer;
  if (file === -17 || file?.e === -17)
    throw new CommandError(
      "MEGA's free download limit is used up for now. Try again later.",
    );
  if (!file?.g) throw missing("MEGA");
  // The key in the link unlocks both the name and the file.
  const key = Buffer.from(secret, "base64url");
  const aes = Buffer.from(key.subarray(0, 16).map((x, i) => x ^ key[i + 16]));
  let name;
  try {
    const cipher = createDecipheriv("aes-128-cbc", aes, Buffer.alloc(16));
    cipher.setAutoPadding(false);
    const text = Buffer.concat([
      cipher.update(Buffer.from(file.at, "base64url")),
      cipher.final(),
    ]).toString("utf8");
    if (!text.startsWith("MEGA{")) throw new Error("Wrong key");
    name = JSON.parse(text.slice(4).replace(/\0+$/, "")).n;
  } catch {
    throw new CommandError("The key in this MEGA link is not right.");
  }
  const start = Buffer.concat([key.subarray(16, 24), Buffer.alloc(8)]);
  return {
    items: [
      {
        urls: [file.g],
        name,
        size: file.s,
        unlock: () => createDecipheriv("aes-128-ctr", aes, start),
      },
    ],
  };
}

export const sites = {
  tiktok: { name: "TikTok", hosts: ["tiktok.com"], open: tiktok },
  facebook: {
    name: "Facebook",
    hosts: ["facebook.com", "fb.watch"],
    open: facebook,
  },
  twitter: { name: "X", hosts: ["x.com", "twitter.com"], open: twitter },
  threads: {
    name: "Threads",
    hosts: ["threads.net", "threads.com"],
    open: threads,
  },
  pinterest: {
    name: "Pinterest",
    hosts: ["pinterest.com", "pin.it"],
    search: true,
    open: pinterest,
  },
  spotifyplay: {
    name: "Spotify",
    hosts: ["open.spotify.com", "spotify.link"],
    search: true,
    open: spotify,
  },
  soundcloud: {
    name: "SoundCloud",
    hosts: ["soundcloud.com"],
    kind: "audio",
    open: soundcloud,
  },
  mediafire: {
    name: "MediaFire",
    hosts: ["mediafire.com"],
    kind: "document",
    open: mediafire,
  },
  videy: { name: "Videy", hosts: ["videy.co"], open: videy },
  sfile: {
    name: "Sfile",
    hosts: ["sfile.co", "sfile.mobi"],
    kind: "document",
    open: sfile,
  },
  mega: {
    name: "MEGA",
    hosts: ["mega.nz", "mega.co.nz"],
    kind: "document",
    open: mega,
  },
};
