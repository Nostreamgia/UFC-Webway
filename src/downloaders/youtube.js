import { randomBytes } from "node:crypto";
import { mkdtemp, lstat, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  TubePull,
  parseTarget,
  buildQualities,
  selectFormats,
  sanitizeFilename,
} from "tubepull";
import { BoundedCache } from "../core/cache.js";
import { CommandError } from "../core/moderation.js";
import { logText } from "../logger.js";
import { FaaYouTube } from "./faa.js";
import { playableVideo } from "./playable.js";
import { youtubeThumbnail } from "./youtube-preview.js";
import { searchYouTube } from "./youtube-search.js";
import { ffmpegPath } from "../core/ffmpeg.js";

const audioBitrates = [128, 192, 320];
const maxInlineBytes = 100_000_000;
const title = (info) => logText(info.title, 180) || "YouTube";
const apiSelection = (type) => ({
  label: `${type === "audio" ? "MP3" : "MP4"} · API original quality`,
  fallback: true,
  options: { type },
});
function durationLabel(seconds) {
  const whole = Math.floor(seconds);
  if (!Number.isSafeInteger(whole) || whole <= 0) return "";
  const minutes = Math.floor(whole / 60);
  const tail = String(whole % 60).padStart(2, "0");
  return minutes < 60
    ? `${minutes}:${tail}`
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${tail}`;
}
async function youtubeStep(log, signal, provider, stage, run) {
  const began = performance.now();
  log.info?.({ provider, stage }, "youtube_stage_started");
  try {
    const result = await run();
    signal.throwIfAborted();
    log.info?.(
      { provider, stage, durationMs: Math.round(performance.now() - began) },
      "youtube_stage_completed",
    );
    return result;
  } catch (err) {
    signal.throwIfAborted();
    log.warn(
      {
        provider,
        stage,
        err,
        durationMs: Math.round(performance.now() - began),
      },
      "youtube_stage_failed",
    );
    throw err;
  }
}
const videoFormats = (info) =>
  info.formats.filter(
    (format) =>
      format.url &&
      (format.kind === "audio" ||
        (/^avc1\b/i.test(format.vcodec ?? "") && !format.hdr)),
  );

export class YouTubeDownloads {
  constructor({
    now = Date.now,
    createClient = (options) => TubePull.create(options),
    fallback = new FaaYouTube(),
    findVideos = searchYouTube,
    prepare = playableVideo,
    cookies = process.env.YT_COOKIES?.trim(),
  } = {}) {
    this.cookies = cookies;
    this.createClient = createClient;
    this.findVideos = findVideos;
    this.prepare = prepare;
    this.fallback = fallback;
    this.requests = new BoundedCache(32, 10 * 60_000, now);
    this.redemptions = new BoundedCache(512, 15 * 60_000, now);
    this.busy = false;
  }
  async client() {
    this.pendingClient ??= this.createClient({
      ffmpegPath,
      requestPacing: { maxConcurrent: 1, minIntervalMs: 500 },
      ...(this.cookies ? { cookies: this.cookies } : {}),
    });
    try {
      return await this.pendingClient;
    } catch (error) {
      this.pendingClient = undefined;
      throw error;
    }
  }
  async search(query, { signal, log }) {
    signal.throwIfAborted();
    query = query.trim();
    if (!query || query.length > 160)
      throw new CommandError("Enter search terms up to 160 characters.");
    try {
      return await youtubeStep(log, signal, "YouTube", "search", () =>
        this.findVideos(query, { signal }),
      );
    } catch {
      signal.throwIfAborted();
      throw new CommandError(
        "YouTube search is unavailable right now. Try again later.",
      );
    }
  }
  videoQualities(info) {
    const heights = [
      ...new Set(
        buildQualities(videoFormats(info), info.durationSec).map(
          (q) => q.height,
        ),
      ),
    ]
      .filter((height) => height <= 1080)
      .sort((a, b) => a - b);
    const preferred = [480, 720, 1080].filter((height) =>
      heights.includes(height),
    );
    return preferred.length ? preferred : heights.slice(-1);
  }
  selection(info, type, quality) {
    if (quality === "original") {
      if (!this.qualities(info, type).includes("original"))
        throw new CommandError("Choose a quality from the offered buttons.");
      return apiSelection(type);
    }
    if (info.fallback)
      throw new CommandError("Choose API original quality from the buttons.");
    if (type === "audio") {
      if (!audioBitrates.includes(Number(quality)))
        throw new CommandError("Choose an audio bitrate from the buttons.");
      try {
        selectFormats(info.formats, { type: "audio", audioFormat: "mp3" });
      } catch {
        return apiSelection(type);
      }
      return {
        label: `MP3 · ${quality} kbps`,
        options: { type, audioFormat: "mp3", audioBitrate: `${quality}k` },
      };
    }
    if (!this.videoQualities(info).includes(Number(quality)))
      throw new CommandError(
        "That video quality is unavailable. Choose one of the offered buttons.",
      );
    let plan;
    try {
      plan = selectFormats(videoFormats(info), {
        type,
        quality: `${quality}p`,
        strict: true,
        container: "mp4",
        codecPreference: ["avc1"],
        allowTranscode: true,
      });
    } catch {
      return apiSelection(type);
    }
    if (plan.video.kind !== "muxed" && !plan.audio) return apiSelection(type);
    return {
      label: `MP4 · ${quality}p`,
      options: {
        type,
        quality: `${quality}p`,
        strict: true,
        container: "mp4",
        videoItag: plan.video.itag,
        ...(plan.audio ? { audioItag: plan.audio.itag } : {}),
        allowTranscode: true,
      },
    };
  }
  qualities(info, type) {
    const values = info.fallback
      ? []
      : type === "audio"
        ? info.formats.some((format) => format.kind === "audio" && format.url)
          ? audioBitrates
          : []
        : this.videoQualities(info);
    return values.length ? values : ["original"];
  }
  defaultQuality(info, type) {
    const choices = this.qualities(info, type);
    if (type === "audio") return choices.includes(128) ? 128 : choices[0];
    return choices.at(-1);
  }
  async api(
    context,
    stage,
    run,
    failure = "Tubepull and the fallback API could not complete this request. Try again later or choose a shorter video.",
  ) {
    try {
      return await youtubeStep(context.log, context.signal, "FAA", stage, run);
    } catch {
      context.signal.throwIfAborted();
      throw new CommandError(failure);
    }
  }
  async primaryFile(info, selection, directory, { signal }) {
    const controller = new AbortController();
    const downloadSignal = AbortSignal.any([signal, controller.signal]);
    const timer = setTimeout(
      () => controller.abort(new Error("YouTube download timed out")),
      90_000,
    ).unref();
    try {
      const result = await (
        await this.client()
      ).download(info, {
        ...selection.options,
        outputDir: directory,
        filename: "download",
        embedMetadata: false,
        embedThumbnail: false,
        chunkSize: 256 * 1024,
        retries: 1,
        signal: downloadSignal,
      });
      downloadSignal.throwIfAborted();
      if (dirname(resolve(result.path)) !== directory)
        throw new Error("Unexpected downloader output path");
      const file = await lstat(result.path);
      if (!file.isFile() || !file.size)
        throw new Error("Empty downloader output");
      const ext = selection.options.type === "audio" ? "mp3" : "mp4";
      if (result.container !== ext)
        throw new Error("Incompatible downloader output");
      return result.path;
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  async removeFiles(directory, log) {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
    }).catch((err) => log.warn({ err }, "youtube_cleanup_failed"));
  }
  async handle(context) {
    const { args, chat, actor, prefix, signal } = context;
    const command = context.command ?? "ytdl";
    const mode =
      command === "mp3" ? "audio" : command === "video" ? "video" : undefined;
    const picker = command === "play";
    signal.throwIfAborted();
    this.requests.prune();
    const selectionId =
      command === "ytdl" && /^[a-f0-9]{12}$/.test(args[0] ?? "")
        ? args[0]
        : undefined;
    const restore =
      selectionId &&
      !this.requests.get(selectionId) &&
      context.guard?.[0] === "yt" &&
      /^[\w-]{11}$/.test(context.guard[1]);
    if (!selectionId || restore) {
      let input = restore
        ? `https://www.youtube.com/watch?v=${context.guard[1]}`
        : (args.length ? args.join(" ") : (context.quoted?.text ?? "")).trim();
      if (!args.length && input.length <= 4000) {
        const links = (input.match(/https?:\/\/[^\s<>]+/gi) ?? [])
          .map((url) => parseTarget(url.replace(/[)\],.!]+$/, "")).videoId)
          .filter(Boolean);
        const ids = [...new Set(links)];
        if (ids.length > 1)
          throw new CommandError(
            "This message includes several YouTube links. Paste the one you want.",
          );
        if (ids.length === 1)
          input = `https://www.youtube.com/watch?v=${ids[0]}`;
      }
      const urlLike =
        /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|(?:m\.|music\.)?youtube(?:-nocookie)?\.com\/|youtu\.be\/)/i.test(
          input,
        );
      let videoId =
        input.length <= 2048 &&
        !/\s/.test(input) &&
        ((!mode && !picker) || urlLike)
          ? parseTarget(input).videoId
          : undefined;
      if (
        !input ||
        input.length > 2048 ||
        (!videoId && (urlLike || input.length > 160))
      )
        throw Object.assign(
          new CommandError(
            `Use ${prefix}${command} <YouTube video URL or search terms up to 160 characters>, or reply to a YouTube link.`,
          ),
          { code: input ? "INVALID_TARGET" : "MISSING_INPUT" },
        );
      if (this.busy)
        throw new CommandError(
          "Another YouTube request is running for this bot. Try again shortly.",
        );
      this.busy = true;
      let next;
      try {
        let match;
        if (!videoId) {
          const results = await this.search(input, context);
          if (!results.length)
            throw new CommandError(
              "No YouTube videos found for those search terms.",
            );
          match = results[0];
          videoId = match.id;
        }
        const infoSignal = AbortSignal.any([
          signal,
          AbortSignal.timeout(20_000),
        ]);
        let info;
        try {
          info = await youtubeStep(
            context.log,
            signal,
            "TubePull",
            "metadata",
            async () => {
              const data = await (
                await this.client()
              ).getInfo(`https://www.youtube.com/watch?v=${videoId}`, {
                signal: infoSignal,
              });
              infoSignal.throwIfAborted();
              if (!data || !Array.isArray(data.formats))
                throw Object.assign(
                  new Error("Invalid primary YouTube metadata"),
                  { code: "INVALID_RESPONSE" },
                );
              return data;
            },
          );
        } catch (error) {
          signal.throwIfAborted();
          const blocked = error?.code === "BOT_CHECK";
          if (blocked) context.log.warn("youtube_server_blocked");
          info = await this.api(
            context,
            "metadata",
            () => this.fallback.getInfo(videoId, { signal }),
            blocked
              ? "YouTube is refusing downloads from the server I run on. It isn't your request, so please try again later."
              : undefined,
          );
        }
        signal.throwIfAborted();
        if (info.isLive || info.isUpcoming)
          throw new CommandError(
            "Live streams and upcoming premieres cannot be downloaded. Choose a finished video.",
          );
        const id = selectionId ?? randomBytes(6).toString("hex");
        const guard = ["yt", videoId];
        const used = this.redemptions.get(id) ?? new Set();
        this.requests.set(id, { chat, info, videoId, used, picker });
        if (picker) {
          const image = await youtubeThumbnail(
            info.thumbnails?.find((item) => item.width >= 320)?.url ??
              info.thumbnails?.[0]?.url ??
              match?.thumbnail,
            context,
          );
          const channel = logText(info.author ?? match?.channel, 100);
          const duration =
            durationLabel(info.durationSec) || logText(match?.duration, 32);
          return {
            text: [
              `🎬 *Nayra · YouTube*\n\n*${title(info)}*`,
              [channel && `👤 ${channel}`, duration && `⏱️ ${duration}`]
                .filter(Boolean)
                .join("  ·  "),
              `🔗 https://www.youtube.com/watch?v=${videoId}`,
              "\nYou can download both. Tap the other format after the first finishes.",
            ]
              .filter(Boolean)
              .join("\n"),
            guard,
            ...(image ? { image } : {}),
            fallbackText: `Reply to this message with *${prefix}mp3* for audio or *${prefix}mp4* for video.`,
            buttons: [
              { text: "🎧 MP3", command: `ytdl ${id} audio` },
              { text: "🎥 MP4", command: `ytdl ${id} video` },
            ],
          };
        }
        if (restore) next = args;
        else if (mode) {
          next = [id, mode, String(this.defaultQuality(info, mode))];
          if (mode === "video") next.push("media");
        } else
          return {
            guard,
            text: `*Nayra · YouTube*\n${title(info)}\n\n${info.fallback ? "Using the fallback API; original quality is available.\n" : ""}What would you like to download?`,
            buttons: ["audio", "video"].map((type) => ({
              text: type === "audio" ? "Audio" : "Video",
              command: `ytdl ${id} ${type}`,
            })),
          };
      } finally {
        this.busy = false;
      }
      return this.handle({
        ...context,
        command: "ytdl",
        args: next,
        guard: undefined,
      });
    }
    const [id, type, requested, delivery] = args;
    const request = this.requests.get(id);
    if (!request || request.chat !== chat)
      throw new CommandError(
        `This download menu expired. Send ${prefix}ytdl <YouTube URL> for a fresh one.`,
      );
    if (!["audio", "video"].includes(type) || args.length > 4)
      throw new CommandError("Choose Audio or Video from the download menu.");
    const isAudio = type === "audio";
    const guard = ["yt", request.videoId];
    const useKey = `${actor}:${type}`;
    if (!actor || request.used.has(useKey))
      throw new CommandError(
        `You already used this download menu. Send ${prefix}ytdl <YouTube URL> to download again.`,
      );
    const quality =
      requested === "auto" && request.picker
        ? String(this.defaultQuality(request.info, type))
        : requested;
    if (!quality) {
      const values = this.qualities(request.info, type);
      const choices = values.map((value) => ({
        text:
          value === "original"
            ? "API original quality"
            : `${value}${type === "audio" ? " kbps" : "p"}`,
        command: `ytdl ${id} ${type} ${value}`,
      }));
      return {
        guard,
        text: `*${title(request.info)}*\nChoose ${values[0] === "original" ? "API original quality; the primary downloader could not provide this format" : type === "audio" ? "MP3 output bitrate" : "video quality (up to 1080p)"}.`,
        ...(values.length > 3
          ? {
              listTitle: "Choose quality",
              sections: [{ title: "Qualities", rows: choices }],
            }
          : { buttons: choices }),
      };
    }
    if (quality !== "original" && !/^\d{2,4}$/.test(quality))
      throw new CommandError("Choose a quality from the buttons.");
    const selection = this.selection(request.info, type, quality);
    if (!delivery) {
      const action = `ytdl ${id} ${type} ${quality}`;
      const document = {
        text: isAudio ? "📎 Document" : "Document",
        command: `${action} document`,
      };
      const media = {
        text: isAudio ? "🎧 Audio" : "Normal media",
        command: `${action} media`,
      };
      const buttons = isAudio ? [media, document] : [document, media];
      const question = isAudio
        ? "Send as Audio or Document?"
        : "Send as a document or normal WhatsApp video?";
      return {
        guard,
        text: `*${title(request.info)}*\n${selection.label}\n\n${question}`,
        buttons,
        ...(isAudio
          ? {
              fallbackText: buttons
                .map(({ text, command }) => `${text}: ${prefix}${command}`)
                .join("\n"),
            }
          : {}),
      };
    }
    if (!["document", "media"].includes(delivery))
      throw new CommandError(
        isAudio
          ? "Choose Audio or Document from the buttons."
          : "Choose Document or Normal media from the buttons.",
      );
    if (this.busy)
      throw new CommandError(
        "Another YouTube request is running for this bot. Try this button again shortly.",
      );
    if (request.used.size >= 32)
      throw new CommandError(
        `This shared menu has reached its download limit. Send ${prefix}ytdl <YouTube URL> for a fresh menu.`,
      );
    this.busy = true;
    request.used.add(useKey);
    this.redemptions.set(id, request.used);
    let directory;
    try {
      const ext = isAudio ? "mp3" : "mp4";
      if (!isAudio)
        await context.reply(
          `⬇️ *Downloading ${selection.label}…*\n🎥 ${title(request.info)}`,
        );
      directory = await mkdtemp(join(tmpdir(), "nayra-ytdl-"));
      let path,
        label = selection.label;
      let useApi = selection.fallback;
      // Makes sure phones can play the video, whichever service it came from.
      const checked = (file) =>
        isAudio
          ? file
          : this.prepare(file, {
              signal,
              tempFile: (extension) => join(directory, `playable.${extension}`),
            });
      if (!useApi) {
        const primary = join(directory, "primary");
        await mkdir(primary);
        try {
          path = await youtubeStep(
            context.log,
            signal,
            "TubePull",
            "download",
            async () =>
              checked(
                await this.primaryFile(
                  request.info,
                  selection,
                  primary,
                  context,
                ),
              ),
          );
        } catch (error) {
          signal.throwIfAborted();
          await this.removeFiles(primary, context.log);
          if (!isAudio)
            await context.reply(
              "The primary download failed. Trying the fallback API; its original quality may differ from your selection.",
            );
          useApi = true;
        }
      }
      if (useApi) {
        const destination = join(directory, `fallback.${ext}`);
        path = await this.api(context, "download", async () => {
          await this.fallback.download({ id: request.videoId }, type, {
            signal,
            destination,
          });
          return checked(destination);
        });
        label = apiSelection(type).label;
      }
      signal.throwIfAborted();
      const file = await lstat(path);
      if (!file.isFile() || !file.size)
        throw new CommandError(
          "The downloaded media is empty. Try again later.",
        );
      const asDocument =
        delivery === "document" || (!isAudio && file.size > maxInlineBytes);
      await youtubeStep(context.log, signal, "WhatsApp", "delivery", () =>
        context.sendFile({
          type: asDocument ? "document" : type,
          path,
          mimetype: isAudio ? "audio/mpeg" : "video/mp4",
          fileName: `${sanitizeFilename(title(request.info)).slice(0, 80)}.${ext}`,
          ...(!isAudio
            ? {
                caption: `🎥 *${title(request.info)}*\n${label} · YouTube${asDocument && delivery === "media" ? "\n📎 Sent as a document to keep the selected quality." : ""}`,
              }
            : asDocument
              ? { caption: label }
              : {}),
        }),
      );
    } catch (error) {
      request.used.delete(useKey);
      throw error;
    } finally {
      if (directory) await this.removeFiles(directory, context.log);
      this.busy = false;
    }
  }
  prune() {
    this.requests.prune();
    this.redemptions.prune();
  }
  clear() {
    this.requests.clear();
    this.redemptions.clear();
    this.pendingClient = undefined;
  }
}
