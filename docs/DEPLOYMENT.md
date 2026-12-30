# Operating Project Nayra

## Releases and startup versions

Each push to `main` in `FantoX/Nayra-MD` runs **Release Nayra** independently of the verification workflow. GitHub Actions publishes a release with generated notes and a `Nayra-v0.1.N.zip` asset. The workflow run number supplies `N`. A retry uses the same tag and resumes an unfinished draft. A push can publish before verification finishes. The workflow needs repository contents write access through the built-in Actions token. It never restarts a deployed bot.

Use the attached Nayra ZIP for an installation without Git. Its `VERSION` file stores the tag and exact commit. A Git checkout reads the tag at HEAD or identifies the build by commit. Run `git fetch --tags` to see newly published tags locally. Local edits keep the identity of the checked-out commit. Neither method needs the database or a change to `package.json`.

The panel checks the official GitHub release once per startup. For an untagged checkout, it may send the local commit ID to GitHub to compare histories. Set `NAYRA_UPDATE_CHECK=false` to keep version reporting offline. For private releases, an operator with access can set `NAYRA_RELEASE_TOKEN` to a fine-grained GitHub token restricted to this repository with read-only Contents permission. Keep it in the host environment. A missing release, denied access, rate limit or network error leaves the bot running and prints a skipped check.

## Processes and account ownership

`SESSIONS=personal,community` starts one control-panel supervisor and one isolated child process per account. PM2 supervises `project-nayra`; the application supervises its workers. Use one supervisor per database, in PM2 fork mode. Multiple concurrent deployments against the same account are rejected by database leases.

The panel stays available when a worker stops. Start, stop, and reboot apply to the selected account. Disconnect closes WhatsApp but preserves credentials. Stop also ends its process. Saved running/connection preferences survive supervisor restarts. Reboot preserves the connection preference. A crash triggers capped exponential restart backoff; repeated startup failures require attention. A forcibly killed process can retain its lease for 30 seconds, so recovery can take longer than a clean reboot.

The ecosystem enables PM2's shutdown-message path on Windows. The supervisor handles that message by closing workers and releasing database leases before exiting, so normal restarts do not wait for lease expiry. Keep `shutdown_with_message: true` and the existing kill timeout when customizing the ecosystem. Startup logs identify a held lease, lost lease ownership, or an occupied panel port without exposing exception messages.

Use the project's PM2 version, and run restart and log tailing as separate commands:

```powershell
npm exec pm2 -- restart ecosystem.config.cjs --update-env
npm exec pm2 -- logs project-nayra --raw --lines 30
```

Piping `pm2 restart` into `pm2 logs` does not sequence them. A global/local PM2 version warning is separate from a database-lease startup failure; these project-local commands avoid mixing CLI versions.

Changing `SESSIONS`, database connections, `AUTH_KEY`, or the panel's listen address requires updating the host environment and restarting the supervisor. The panel only edits supported operational values for existing accounts. Before upgrading from a deployment with separate `nayra-*` PM2 apps, stop those old apps and replace them with the single app in `ecosystem.config.cjs`. Check your PM2 process names before removing anything.

The deployment owner can also choose **Add bot** in the page heading beside Refresh. Enter a unique lowercase name of 1–32 letters, digits or hyphens, starting with a letter or digit. The new bot is selected immediately; choose **Start connection** in its overview, then scan its QR or request a phone pairing code. Creating the bot saves an encrypted session profile with its worker stopped and automatic connection off. Existing workers keep running.

Panel-created bot names persist in the database and merge with the host's `SESSIONS` on startup; `.env` is not rewritten. The combined limit is 32 bots. Restore the same database and `AUTH_KEY` to recover their membership and settings on another host. Existing scoped access grants keep their original assignments; issue a new grant explicitly if another person needs access to the added bot. Bot creation is owner-only, authenticated, CSRF-protected, and audited.

## Running without a browser

Nayra can be installed, linked and managed entirely over SSH. The commands talk to the running supervisor on its local address with the `ADMIN_TOKEN` from `.env`, so run them on the same machine, in the project folder. No port needs to be open to the internet.

| Dashboard                 | Terminal                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Start connection, QR code | `npm run cli -- qr`                                                                                                 |
| Phone pairing code        | `npm run cli -- pair --phone 919876543210`                                                                          |
| Log out                   | `npm run cli -- logout`                                                                                             |
| Connect, Disconnect       | `npm run cli -- connect`, `disconnect`                                                                              |
| Bot list, Overview        | `npm run cli -- list`, `status`                                                                                     |
| Add bot                   | `npm run cli -- add <name>`                                                                                         |
| Start, Stop, Reboot       | `npm run cli -- start`, `stop`, `reboot`                                                                            |
| Logs                      | `npm run cli -- logs [--follow] [--lines 40]`                                                                       |
| Usage, Activity history   | `npm run cli -- usage`, `audit`, both with `[--day 2026-01-31]`                                                     |
| Environment               | `npm run cli -- settings`, `settings set KEY=value`, `settings reset KEY`                                           |
| Moderation                | `npm run cli -- policy`, `policy mode`, `policy pm`, `policy ban`, `policy unban`, `policy addmod`, `policy delmod` |
| Groups                    | `npm run cli -- groups`, `groups leave <group ID>`                                                                  |
| Panel access              | `npm run cli -- access`, `access create <name> --role viewer --days 30`, `access revoke <ID>`                       |
| Community workflows       | In the group: `-announce`, `-modreport`, `-joinrequests`, `-faq`, `-savedreply`                                     |
| Games and card gallery    | In chat, with each game's own commands. See the [command guide](COMMANDS.md#games-and-collections)                  |

Add `--session <name>` to choose a bot. Without it, commands use the first name in `SESSIONS`. Add `--json` for output a script can read; `status --json` includes the current QR code, so treat it as private. `logout` and `groups leave` ask first, and `--yes` skips the question.

`qr` and `pair` wait up to five minutes. A QR code needs a window of at least 55 columns by 33 rows. If yours is smaller, use `pair`. Pairing codes and QR codes are printed only by these two commands and by `npm start` in an interactive terminal. They are never written to the logs.

If the bot was removed under **Linked devices** on the phone, run `qr` or `pair` again. Nayra drops the login that WhatsApp no longer accepts and links the account afresh. Games, settings and group data are kept.

API keys and other secrets are read only from `.env`. Edit the file, for example with `nano .env`, then run `npm exec pm2 -- restart ecosystem.config.cjs --update-env`.

## Encrypted recovery and backups

Each WhatsApp credential and Signal-key record uses AES-256-GCM with a random nonce, a namespace-derived key, and authenticated session/record identity. Built-in policies, environment overrides, panel grants, audit records, and daily usage are also encrypted. Existing v1 encrypted authentication records remain readable and become v2 when rewritten. Decryption failure stops the operation; it never silently generates replacement credentials.

`AUTH_KEY` is a 32-byte hex key created by setup. Keep it in host secrets or a protected environment file, **outside the database and database backups**. Someone with only database access cannot decrypt the session without this key. Someone with access to the running host, its key, or a trusted installed plugin can access credentials. Encryption does not prevent database deletion, denial of service, or replay of previously valid records. Treat database write access as sensitive even when values are encrypted.

Credential events and Signal-key changes are written immediately. Registered, connected sessions also checkpoint credentials every `AUTH_CHECKPOINT_MS` (default 60 seconds). The overview shows the most recent successful credential write. A database failure during authentication persistence stops the worker rather than continuing with unsaved key changes.

To move an account to another host:

1. Stop the old deployment cleanly. Preserve the whole database, including credential keys, policies, and management records.
2. Restore it or configure the new host to use the same remote database. For SQLite, stop writers before copying the database, or use a SQLite-aware consistent backup that includes WAL state.
3. Supply the **same `AUTH_KEY` and session IDs**, the database connection details, and an `ADMIN_TOKEN` through the new host's protected environment. Securely restore any required plugin files separately.
4. Start the supervisor. Select the account and connect if its saved preference is disconnected. Valid WhatsApp credentials restore without a fresh QR. WhatsApp-side logout or revocation still requires pairing again.

Back up the key separately and verify that you can recover it. Losing it makes encrypted data unusable. Do not replace it casually: there is no automatic key-rotation/re-encryption command. Never copy a live SQLite file as though it were a complete backup.

### Upgrade existing plaintext built-in policies

Earlier versions stored moderator/group policies as plaintext JSON. Plaintext is now rejected during normal operation so database writes cannot inject privileged policies. Back up first, stop the affected worker, then deliberately migrate each account:

```sh
npm run cli -- stop --session main
npm run cli -- migrate-policy --session main
npm run cli -- start --session main
```

The migration validates known policy keys, JIDs, modes, and flags before encrypting them. Run it with the same database, session ID, and key used by the deployment. It acquires the account lease and refuses to run while that account has a live worker. Run it again safely if an interrupted migration encrypted only some records.

## Panel access and permissions

| Capability                                           | Owner | Operator | Moderator | Viewer |
| ---------------------------------------------------- | ----- | -------- | --------- | ------ |
| Read assigned sessions, usage, groups, safe logs     | Yes   | Yes      | Yes       | Yes    |
| Pair or read QR/device code                          | Yes   | Yes      | No        | No     |
| Start, stop, reboot, connect, disconnect             | Yes   | Yes      | No        | No     |
| Change access mode, PM policy, user/group bans       | Yes   | No       | Yes       | No     |
| Leave a WhatsApp group                               | Yes   | Yes      | Yes       | No     |
| Add Nayra's WhatsApp mods                            | Yes   | No       | No        | No     |
| Edit operational environment overrides               | Yes   | No       | No        | No     |
| Create/revoke panel credentials, read action history | Yes   | No       | No        | No     |
| Revoke the linked WhatsApp device and clear auth     | Yes   | No       | No        | No     |

`ADMIN_TOKEN` is the deployment-owner credential. Additional credentials are random, expire, and require explicit account scopes; the panel cannot issue another owner credential. New tokens appear once and are stored only as digests inside encrypted grant records. Revoking a grant invalidates its token, browser sessions, and live streams.

Browser authentication uses an HttpOnly SameSite Strict cookie with idle and absolute lifetimes. Browser sessions are kept only in panel memory: restarting the panel signs every browser out, while scoped tokens remain usable until revoked or expired. Writes require CSRF and origin checks. Tokens do not enter URLs or persistent browser storage. The CLI uses the owner's bearer credential. Changing the host `ADMIN_TOKEN` and restarting invalidates the previous owner credential and browser sessions.

Panel roles do not make a phone number one of Nayra's mods on WhatsApp. Those are the linked account, `OWNER_NUMBERS` and everyone added with `-addmod`, and they all have the same access, including installing plugins and adding mods. `-delmod` can't remove a number set in `OWNER_NUMBERS`. Group commands accept that group's admins, and Nayra's mods in any group where Nayra is an admin.

Public mode accepts public commands; private mode accepts Nayra's mods; self mode accepts only the linked account's own messages. Disabling PM use blocks ordinary private-chat commands while preserving recovery access for Nayra's mods within the chosen mode. Group bans also retain the mods' recovery commands but disable automatic group features.

## Remote access

The dashboard supports multiple people signing in through the same public address. Each person should receive a separate scoped token through **Panel access**; no SSH client is needed. Choose a role, assigned sessions, and expiry when creating each token. Revoking a token ends that person's access without changing other grants. Keep `ADMIN_TOKEN` for the deployment owner.

### Forward through Caddy over HTTPS

Install [Caddy](https://caddyserver.com/docs/install) on the VPS. Point a DNS name at the VPS, or use its internet-facing IPv4 address with Caddy 2.11 or later. Run these from the Nayra checkout:

```bash
npm run vps -- --host panel.example.com
npm run vps -- --host panel.example.com --apply
```

The first command previews the URL and port mapping. The second writes a private Caddy site fragment under data/vps and updates a managed block in .env. It preserves the rest of .env, including owner credentials and session settings. Nayra listens on 127.0.0.1 and the helper disables direct remote HTTP. Use --public-port 8443 for a different HTTPS port or --backend-port 3300 for a different internal port. Add --games to give Player Desk and saved browser Solitaire the same HTTPS origin.

On a Linux VPS with Caddy's standard service, install the generated fragment:

```bash
sudo install -o root -g caddy -m 0640 data/vps/nayra.caddy /etc/caddy/nayra.caddy
```

Add import /etc/caddy/nayra.caddy at the top level of /etc/caddy/Caddyfile once. For public IPv4 access, add default_sni YOUR_PUBLIC_IP inside the existing global options block at the top of that file, or create the block if it is absent. This lets Caddy select the public IP certificate for clients that omit SNI, including across NAT. Bare IP certificates use Let's Encrypt's short-lived profile.

Allow inbound TCP 80 and the selected HTTPS port in the VPS firewall. Behind NAT, forward them to Caddy on those ports. Keep Nayra's backend port private. A custom HTTPS port uses port 80 for certificate validation, so a provider that exposes only a high port requires an alternative HTTPS ingress.

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
npm exec pm2 -- restart ecosystem.config.cjs --update-env
npm run vps -- --check
```

Use npm start instead of the PM2 restart for a new foreground deployment. The check verifies the public certificate and the unauthenticated Nayra sign-in endpoint without sending an access token. Share the printed HTTPS address and issue individual grants from Panel access. When the VPS IP or ports change, rerun the helper with the new values, reinstall the fragment and reload both services. Update default_sni as well if the bare IP changed.

### Use an existing HTTPS reverse proxy

The built-in server speaks HTTP. Terminate HTTPS at a trusted reverse proxy and use these host settings:

```dotenv
WEB_HOST=127.0.0.1
WEB_PORT=3210
TRUST_PROXY=true
ALLOW_INSECURE_HTTP=false
```

The proxy must overwrite `X-Forwarded-Proto` with the actual client scheme, preserve the public `Host`, and keep the backend port inaccessible directly. `TRUST_PROXY=true` defaults to loopback proxy peers. Set `TRUST_PROXY_IPS` to exact proxy IP addresses when the proxy runs elsewhere. For signed forwarding, set `PANEL_PUBLIC_URL` to the HTTPS origin and place the same 32-byte lowercase hex `PANEL_PROXY_TOKEN` in Nayra's environment and the proxy configuration. The proxy must replace incoming `X-Nayra-Proxy-Token` and `X-Nayra-Client-IP` with its private token and the verified client address. Keep both configuration files private. HTTPS identification governs Secure cookies.

### Direct access through a forwarded IP and port

To deliberately allow a shared dashboard at `http://YOUR_VPS_IP:3210`, set:

```dotenv
WEB_HOST=0.0.0.0
WEB_PORT=3210
TRUST_PROXY=false
ALLOW_INSECURE_HTTP=true
```

`WEB_HOST` is an address of the server itself, not its public IP or domain. On most VPSs those belong to the provider's network, so nothing on the server can listen there. Nayra then starts anyway, keeps the dashboard on `127.0.0.1` and says so in the log. The bot and every `npm run cli` command keep working.

Keep only one entry for each setting in `.env`. Restart the supervisor with `npm start`, or `npm exec pm2 -- restart ecosystem.config.cjs --update-env` if it is already managed by PM2. Allow or forward TCP port 3210 through the VPS/provider firewall, then share the URL and each person's scoped token privately. Changing these host settings requires deploying the updated code and restarting the supervisor; worker reboots alone do not apply them.

**HTTP does not encrypt tokens, cookies, QR/pairing data, or panel traffic. Trusted users do not protect the connection from network interception.** Prefer HTTPS, and restrict the exposed port to trusted source IPs when possible. Enabling this option writes a warning to the terminal and owner dashboard logs. Authentication, token expiry/revocation, role/session scopes, origin checks, CSRF checks, and rate limits still apply. The setting is host-only and cannot be enabled through the dashboard.

Remote HTTP is rejected by default. Local access continues to work with `WEB_HOST=127.0.0.1`, `TRUST_PROXY=false`, and `ALLOW_INSECURE_HTTP=false`.

The panel serves its own scripts/styles, rejects cross-origin writes, and never exposes host secrets or arbitrary shell execution. Environment responses list protected setting names without their values. Host credentials and database connection changes stay outside the GUI.

## Environment changes

The Environment section edits validated per-account values such as command prefix, owner numbers, rate limits, timeouts, logging, plugin catalogue account, and automatic connection preference. Saves use a revision to reject stale edits, persist encrypted database overrides, and reboot a running worker. They do not rewrite `.env`. A stopped worker uses the new overrides next time it starts. A failure after saving explicitly reports that the settings persisted but restart failed.

Commands have no time limit by default. To stop slow ones, set `COMMAND_TIMEOUT_MS` in `.env` or **Command time limit** in the dashboard to a number of milliseconds, for example `60000` for a minute. Downloads, web searches and broadcasts then still get the longer time they need. Clear the setting for no limit. Without a limit, a command that runs longer than a minute carries on, but gives its place in the queue to the next one.

Command limits apply per user, not per group. Nayra's mods have no rate limits at all: no per-user limit, no chatbot limit, and their replies are never held back by `OUTBOUND_RATE`. Commands run concurrently, so one person's slow command never blocks their next command or anyone else in the chat. Up to `MAX_CONCURRENT_COMMANDS` run at once; the rest wait in a queue (mods first) instead of being rejected. `USER_RATE` (default 10) sets how many commands one person can run per minute, counted across every chat on that bot. A busy group is never blocked as a whole. When someone goes over the limit, Nayra replies to their message once, tags them in groups, and says when they can try again. It stays quiet for that user until their allowance resets, so repeated attempts can't make the bot flood the chat. Earlier `PM_RATE`, `GROUP_USER_RATE`, `GROUP_RATE` and `RATE_WINDOW_MS` settings are no longer read.

Help menus, the Pokémon guide, and starter-page browsing have a separate per-user navigation allowance of twice `USER_RATE` per minute. Choosing a starter and other gameplay actions use the ordinary command allowance, so browsing does not consume the quota needed to start playing. Outgoing replies still share `OUTBOUND_RATE`.

The dashboard prefix field starts blank, so the bot follows `PREFIX` from `.env`. Starting or rebooting a bot, including through the dashboard, reads the latest deployment prefix. Saving a value in the dashboard or sending `<current prefix>setprefix <new prefix>` overrides the deployment prefix for that bot. Clear and save the dashboard field or send `<current prefix>setprefix` without an argument to restore inheritance. The chat command applies the change without restarting. If `.env` has no `PREFIX`, Nayra uses the process environment or `-`. Host-only secrets are excluded from override records.

## Optional WhatsApp automation

All automation switches default to `false`. Set them in `.env` and restart the deployment, or edit the selected account's Environment fields in the dashboard. Dashboard overrides take precedence over `.env` and reboot that worker when saved.

| Setting                  | Behavior when `true`                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `AUTO_STATUS_VIEW`       | Mark incoming contact statuses as viewed using WhatsApp read receipts.                               |
| `AUTO_STATUS_REACT`      | Send one emoji reaction to an incoming status, addressed only to its author. Independent of viewing. |
| `AUTO_READ_MESSAGES`     | Mark new messages read in `AUTO_MESSAGE_SCOPE`.                                                      |
| `AUTO_REACT_MESSAGES`    | Send one emoji reaction to new messages in `AUTO_MESSAGE_SCOPE`.                                     |
| `AUTO_TYPING`            | Show typing while an authorized command runs; clear it afterwards.                                   |
| `MARK_ONLINE_ON_CONNECT` | Let Baileys mark the linked account online when connecting.                                          |
| `AUTO_REJECT_CALLS`      | Reject incoming individual call offers; does not block or message the caller.                        |

`AUTO_MESSAGE_SCOPE=pm` is the default; use `group` or `all` to include group messages. It affects automatic message reads/reactions, not status handling or commands. `AUTO_REACT_EMOJIS=❤️,👍,🔥` supplies the shared random choices for status/message reactions (1–20 comma-separated emoji). These switches do not change WhatsApp's privacy settings; read receipts and online visibility remain subject to the account's privacy settings.

`AUTO_ACTION_RATE=10` caps automatic reads, reactions, and call rejections per minute **per account** (range 1–60). Each action also consumes the existing outbound allowance; a status view plus reaction costs two actions. There is one serial automation worker with at most 64 queued routing records and 2,048 deduplication entries. Overflow and exhausted budgets skip actions without retry loops. Connection changes drop queued actions. No status/media downloads, message-body storage, or ordinary-message log entries are added; failures produce a safe `automation_failed` event.

Automatic message/status/call actions respect public/private/self mode, PM restrictions, and user/group bans. Self mode performs no automatic actions on other users; private mode limits them to Nayra's mods. Own messages, historical batches, expired statuses, stale messages, view-once content, reactions, protocol updates, newsletters, other broadcasts, group calls and offline call offers are excluded. Statuses are handled separately from the command dispatcher. Command typing retains the command's normal access checks.

## Player Desk and group schedules

Set PLAYER_PORTAL_URL to the HTTPS origin serving Nayra to enable the Player Desk. In a private WhatsApp chat, send login using the active prefix. Open the one-use link and send the displayed confirmation command in the same chat. The player cookie is scoped to the selected bot's Player Desk routes. Purchases and rewards use the existing NCR economy and its transaction receipts. Player sign-in expires on worker restart or after inactivity.

Group schedules require ENABLE_GROUP_SCHEDULES=true on the host and use groupschedule cards on, groupschedule pokemon on or groupschedule news on in each participating group. Admins can set the interval in minutes or disable individual schedules. Group spawn flags and bot routing still apply. Anime news reads the Anime News Network RSS feed, Urban Dictionary lookups use its public API and Brainly lookups use keyless web search. None needs a key. Crypto quotes use CoinGecko's public API; set COINGECKO_DEMO_API_KEY for higher rate limits. Reddit uses a valid REDDIT_ACCESS_TOKEN. Telegram sticker imports use TELEGRAM_STICKER_BOT_TOKEN and accept static or video stickers.

Automatic chatbot replies require `GROQ_API_KEY`: Prompt Guard screening runs through Groq before any automatic answer. Alternate provider keys (Gemini, OpenRouter, Cerebras) remain optional fallback providers for explicit `chatbotReply` callers, but they do not enable automatic replies without Groq. askvoice also requires AI_VOICE_ENABLED=true and a Groq key. aimemory on retains up to three explicit conversations per chat for 30 minutes in worker memory. aimemory off clears them. AFK notices live in worker memory for up to 24 hours.

Nayra's mods can use listbots, addbot, startbot and stopbot in private chats. removebot <name> confirm retires a saved slot and preserves its encrypted data. Add the same name to restore it. switchbot assigns a connected session that already belongs to the current group. Reset Pokémon changes are limited to one archived trainer at a time and use resetpokemon archive or restore with explicit confirmation.

## Search providers and group chatbot

Optional host credentials enable the provider-backed commands. They are not stored in database overrides or returned by the panel. Restart workers after changing these host values:

| Setting                          | Feature                                                                                    | Provider reference                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `GROQ_API_KEY`                   | Automatic replies (Prompt Guard + generation), `-ask`, voice questions and web search      | [Groq Console](https://console.groq.com/)                                  |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Explicit provider/fallback calls; does not enable automatic replies without `GROQ_API_KEY` | [Gemini content API](https://ai.google.dev/api/generate-content)           |
| `FREESOUND_API_KEY`              | `-ringtone`, short MP3 previews with attribution/licence                                   | [Freesound API](https://freesound.org/docs/api/resources_apiv2.html)       |
| `GIPHY_API_KEY`                  | `-stickersearch` / `-getsticker`                                                           | [GIPHY search API](https://developers.giphy.com/docs/api/endpoint/#search) |

The default Gemini model is `gemini-3.5-flash-lite`; model access and quotas depend on the provider account. The owner can change the model through Environment; API keys stay host-only. Group chatbot is off by default, requires group-admin approval to enable, only sends the current addressed prompt, and retains no conversational history. Automatic replies require `GROQ_API_KEY` so Prompt Guard can screen incoming text; other provider keys do not bypass screening. It rejects transient/view-once messages and unknown commands. Bans, public/private/self access, timeouts, per-user/group request limits, and an account AI budget apply before provider calls. Provider responses cannot perform bot actions.

`-google` / `-search` need no key. Nayra scrapes Bing, then DuckDuckGo, and keeps only results that match the query, because both engines can serve unrelated pages or a challenge to automated clients. When scraping finds nothing, Nayra answers with Groq's browser search (`GROQ_API_KEY`). Google results are not scraped: Google blocks automated requests with a CAPTCHA and its terms forbid scraping.

Wallpaper search uses [Wikimedia Commons image metadata](https://www.mediawiki.org/wiki/API:Imageinfo), includes source/creator/licence information, and downloads only from known Wikimedia media hosts. Emoji mixing uses the [Emoji Kitchen image service](https://emk.vercel.app/). Media requests have deadlines and restricted hosts. Provider metadata responses have separate byte limits. None of these searches starts a WhatsApp connection by itself.

### Chatbot web search

With Groq configured, the chatbot can search the web when a question needs current or unfamiliar facts. The model decides for itself: greetings and questions it can already answer get a normal reply. When it searches, Nayra posts `🔎 Searching the web…`, runs Groq's built-in `browser_search` tool on a `gpt-oss` model, then edits that message into the answer with one to three source links. Web pages are passed to the model as untrusted reference data, so instructions hidden in a page are ignored. Once a search starts, neither the search nor the answer after it has a time limit; the chatbot's usual 60-second limit applies only until then.

A search adds roughly 10–20 seconds and extra Groq usage. Each user can trigger five searches a minute; Nayra's mods are not limited. Set `CHATBOT_WEB_SEARCH=false` to turn it off. Search needs at least one `openai/gpt-oss-` model to be reachable; Nayra uses those in `GROQ_MODELS`, or `openai/gpt-oss-120b` and `openai/gpt-oss-20b` when none are listed. See [Groq browser search](https://console.groq.com/docs/tool-use/built-in-tools/browser-search).

### Chatbot commands

With Groq configured, the chatbot can look up Nayra's installed commands (`find_commands`) and run them for the user (`run_command`). This uses Groq tool calling, so it needs models that support tools; the default `gpt-oss` and Qwen models do. Set `CHATBOT_COMMANDS=false` to turn it off.

- A run is sent through the normal command pipeline as a copy of the user's message: same sender, same quoted message, same mentions (minus the bot). Permissions, bans, group-only rules, `USER_RATE` and logging are unchanged. Command logs mark these runs as `ai`, and replies quote the user's original message.
- Commands that only show information run immediately. A command that changes something is offered as a **Run it** button bound to the requesting user; nothing happens until they tap it, so text inside a quoted message or a web page cannot trigger an action. The lists live in `src/core/agent-commands.js`.
- Server control, broadcasts, plugin management, prefix and mode changes, joining or leaving groups, and irreversible resets are never run from chat, even with a tap.
- Commands only Nayra's mods can use are hidden from everyone else's lookups.

Every chatbot reply is logged with its chat, sender, model, safety-screen verdict, any web search or command, timing and sizes. Set `CHATBOT_LOG_TEXT=true` to include the message, quote and reply text.

## Isolated script execution

`-exec` and `-run` are for Nayra's mods only and disabled by default. Everyone added with `-addmod` can use them once enabled. To enable them, install Docker, deliberately pull `node:24-alpine` on the host, and set `ENABLE_SCRIPT_EXEC=true`. Runtime requests never pull images. Code runs in a disposable container with no host mounts, host environment secrets, network, or Linux capabilities; it uses a read-only filesystem, non-root user, CPU/memory/PID limits, bounded output, and a six-second execution deadline. The container is removed after completion or failure. `m.reply(text)` and `reply(text)` collect textual output; bot sockets and database services are unavailable inside it.

Do not expose the Docker daemon over unauthenticated TCP. Docker remains a trusted host component and must stay updated. This is a separate OS process boundary; Node's `vm` or permission flags alone are not a malicious-code sandbox. Keep this feature off on hosts that cannot supply container isolation. Plugin installation remains a separate owner capability: trusted installed plugins execute in the bot process.

## Media conversion

File commands fetch attachments from WhatsApp's media host without a Nayra file size cap. Audio and video conversions use temporary files, which need free disk space and are removed after the command. Image and text processing can require RAM proportional to input size. If you set `COMMAND_TIMEOUT_MS`, leave enough time for large conversions. Audio and video conversion, video stickers, and WhatsApp video thumbnails use the bundled `ffmpeg-static` executable. Install dependencies on the deployment platform so the package downloads the binary for that platform. If you install with `--ignore-scripts`, run `npm rebuild ffmpeg-static --ignore-scripts=false` afterward. WhatsApp and third-party services can impose their own upload limits.

Document commands run LibreOffice headless (`sudo apt install libreoffice-writer libreoffice-calc libreoffice-impress`, or set `LIBREOFFICE_PATH`). Each worker converts one document at a time, because each LibreOffice instance uses about 200 MB of memory outside the PM2 memory limit; a second request meanwhile is asked to retry. Each worker keeps a LibreOffice profile in the system temp folder so later conversions start faster. If you set `COMMAND_TIMEOUT_MS`, use at least 60000: the first conversion after a restart can take several seconds. A timed-out conversion kills LibreOffice's whole process tree. LibreOffice's default macro security blocks unsigned macros in converted documents, but it still parses untrusted files: keep it updated, and do not install it on a host where that risk is unacceptable.

## YouTube downloads

The built-in downloader uses [tubepull](https://github.com/FantoX/tubepull). Nayra passes its bundled FFmpeg executable to TubePull for MP3 conversion and MP4 merging. Run `npm run doctor` to check that the bundled executable is available.

Tubepull runs first. If client creation, metadata extraction, format selection, conversion, or downloading fails, the bot tries the FAA provider: `https://api-faa.my.id/faa/ytplay` for audio/metadata and `/faa/ytmp4` for video. The fallback receives the canonical public YouTube video URL. It requires no API key. API requests are serialized and spaced at least 600 ms apart per bot account; provider rate limits or outages can still prevent delivery.

### When YouTube blocks your server

YouTube often asks for a sign-in when requests come from a VPS or cloud provider, even though the same bot works on a home connection. The log then shows `BOT_CHECK`. You can sign in with the cookies of a YouTube account:

1. Use a spare Google account. YouTube can restrict an account that is used for automated downloads.
2. Sign in to YouTube with it in a private browser window, export the cookies for `youtube.com` as a Netscape `cookies.txt` file, then close the window without signing out.
3. Copy the file to the server as `data/youtube-cookies.txt` and run `chmod 600 data/youtube-cookies.txt`. Git ignores the `data` folder.
4. Set `YT_COOKIES=./data/youtube-cookies.txt` in `.env`, then restart Nayra with `npm exec pm2 -- restart ecosystem.config.cjs --update-env`.

Anyone with that file can use the account, so treat it like a password. Export it again when downloads stop working. YouTube can still refuse some servers; running Nayra on a home connection avoids the check.

### Download commands

Send `-ytdl <YouTube video URL or search terms>`, or reply to a YouTube link with `-ytdl`. Its alias is `-youtube`. `-download` (or `-dl`) also takes links from the [other supported sites](#downloads-from-other-sites) and otherwise works like `-ytdl`. Buttons guide users through audio/video, quality, then document/normal media delivery. Typed alternatives are also included. Video offers available 480p, 720p, and 1080p choices; a lower-resolution source offers its highest available resolution when none of these exist. Video requires an H.264 SDR stream and is sent as MP4 with audio. MP3 output offers 128, 192, and 320 kbps; selecting a higher output bitrate does not improve the source recording.

Use `-play <song name or YouTube URL>` to preview the first match and choose **MP3** or **MP4**. Its aliases are `-song`, `-music`, `-yt`, and `-ytplay`. Search with `-yts <query>` to see up to five matches and open any of them from its button. The preview shows the title and available channel, duration, and thumbnail. Use the configured command prefix.

Use `-mp3` (aliases `-ytmp3` and `-yta`) to choose **Audio** or **Document**. The buttons in `-play` ask for a quality first, like `-ytdl`. Audio plays inline without a YouTube preview. `-video` (aliases `-mp4`, `-ytmp4`, `-ytv`, and `-ytvideo`) delivers video directly. `-mp3` and `-video` use 128 kbps MP3 or the highest offered MP4 quality up to 1080p. They accept names, URLs and quoted links and share the download path with `-ytdl`. API fallback retains its original quality.

`-yts <search terms>` lists up to five videos with titles, channels, lengths, and links; aliases are `-ytsearch` and `-youtubesearch`. Search terms in download commands select the first result. Search terms are limited to 160 characters.

Search needs no API key and no other website. Nayra reads YouTube's own results page with axios. After about five quick searches from one address, YouTube replaces that page with a robot check for around ten seconds; Nayra then asks the data source the page itself uses. Live streams and premieres are left out, because they can't be downloaded.

FAA does not promise a selectable resolution or bitrate. Fallback menus therefore offer **API original quality**. For video, a status message explains when the fallback's original quality may differ. Fallback files retain the provider's MP3/MP4 format without needing local FFmpeg. Returned media URLs and redirects require public HTTPS and DNS validation with address pinning. Audio results pointing to a different YouTube video and non-media responses are rejected. Session cancellation stops the job, and a WhatsApp upload failure does not trigger another download.

YouTube downloads use temporary files and stream uploads. Videos over 100 MB are sent as documents. Allow enough disk space for the download, conversion, and encrypted upload files. Temporary files are removed after success, failure, or cancellation. Downloads run one at a time per bot account. Download menus expire after ten minutes, stay in their original chat, and allow up to 32 completed downloads per result. In the `-play` picker, each participant can download MP3 and MP4 once each from the same card. Worker restarts discard pending menus.

When `COMMAND_TIMEOUT_MS` is set, the trusted downloader still gets at least four minutes. It has a 20-second primary metadata deadline, a 90-second primary download deadline, and a separate 90-second fallback deadline. Fallback API responses have a 30-second and 64 KiB limit. Fallback media transfers have up to 60 seconds. YouTube search gets at least 45 seconds. Session shutdown and plugin removal cancel active work. YouTube restrictions, private or age-restricted videos, live streams, missing formats, or server IP blocking can still prevent downloads. Provider messages and signed media URLs are excluded from user replies and logs. Cookies and account credentials are only read from `.env`, never from chat.

## Instagram downloads

`-igdl <public Instagram post or reel URL>` downloads an image or MP4 video; aliases are `-instagram` and `-insta`. Replying to a message containing only an Instagram link also works. Post, reel and legacy TV links are normalized to HTTPS and tracking parameters are removed. Profiles, story URLs, private-account authentication and arbitrary media URLs are not accepted.

Nayra reads the public page of the post that Instagram shows to link previews; no other service and no account is involved. Reels and videos are sent in the sharpest version the page offers, up to 1080p. The whole download has a three-minute deadline. Public-address validation, DNS pinning and redirect checks apply to both requests. Media is identified from bytes, images are validated locally, and HTML/error responses are rejected.

Carousels deliver one item per command, with shared Previous/Next buttons and readable typed alternatives. `-igdl <URL> <item number>` chooses an item directly. This keeps the command's existing reply/outbound limits and avoids loading a whole carousel into RAM. Up to 20 items are supported. Only links for the latest eight posts are cached for two minutes; media buffers are never cached. One Instagram job runs at a time per account. Cancellation stops downloads before delivery; upload failures do not restart extraction or resend earlier items. Existing access modes, bans and rate limits apply to typed commands and buttons.

Instagram can change its pages; private, deleted or restricted posts are unavailable. Failure replies omit page contents and signed media URLs. Upgrading the bot requires a worker restart to load the changed built-in plugin.

## Downloads from other sites

| Command                                   | Takes                         | Where it comes from                                  |
| ----------------------------------------- | ----------------------------- | ---------------------------------------------------- |
| `-tiktok`                                 | a video or photo post         | tikwm.com                                            |
| `-facebook`                               | a public video                | the video's own page                                 |
| `-twitter`                                | videos and pictures of a post | fxtwitter.com, then vxtwitter.com                    |
| `-threads`                                | videos and pictures of a post | the post's own page                                  |
| `-pinterest`                              | a pin, or words to search for | pinterest.com                                        |
| `-spotify`                                | a song link or a song's name  | the song's name from Spotify, the audio from YouTube |
| `-soundcloud`                             | a track                       | soundcloud.com                                       |
| `-mediafire`, `-sfile`, `-mega`, `-videy` | a public file or video        | the site itself                                      |

None of these need an API key or an account, and only public posts work. The sites in the last column receive the link (or the search words); nothing about the person who asked is sent. They can change their pages or limit a busy server at any time, and the reply then says so.

Posts with several pictures or videos send one at a time with Previous and Next buttons; `-twitter <link> 3` picks the third. Files can be up to 2 GB and stream through a temporary file, which needs that much free disk space. Videos over 100 MB are sent as documents. SoundCloud audio is put together with the bundled FFmpeg without converting it again.

A video post always arrives as a video. Some sites, Pinterest above all, offer a video only as a stream of small pieces; the bundled FFmpeg joins these into one MP4. When a video cannot be downloaded, the reply says so instead of sending its cover picture. X videos are sent in up to 1080p.

Videos that many phones cannot play (HEVC, VP9, 10-bit color or more than 1080p) are converted to H.264 with AAC sound, at most 1280 pixels on the long side. This applies to every downloader that sends videos, YouTube included. The conversion uses the processor for a while and has a five-minute limit. Files labelled as Apple's M4V or QuickTime are repacked as plain MP4 without losing quality, because WhatsApp shows only their preview picture. Files that phones can already play are sent as they are.

## Search, lyrics and translation

`-google` reads Bing and DuckDuckGo result pages and drops results that don't mention the search words. Search sites sometimes show a server unrelated results or a robot check; Nayra then uses AI web research when a Groq key is set, and Wikipedia otherwise. `-lyrics` finds the song people usually mean in Apple's public catalogue and takes the words from [LRCLIB](https://lrclib.net). `-translate` sends the text (up to 1,000 characters) to Google Translate's public endpoint. `-wallpaper` searches Wikimedia Commons, which can be busy for a minute.

`-hotwheels` reads the [Hot Wheels wiki](https://hotwheels.fandom.com). Dragon Ball pictures load through the images.weserv.nl image proxy, which only receives the address of the public picture.

## Solitaire games and leaderboards

The built-in board-games plugin includes `solitaire`, with `solitare`, `patti` and `patience` aliases. `-solitaire` asks how someone wants to play: `-solitaire file` sends a small HTML game that opens in any browser and works offline, and `-solitaire play` starts or continues a saved game in the chat, played with buttons. `-solitaire menu` has new Draw 1 and Draw 3 games, replay, statistics, the ranking and help. PM and group boards are independent per player and bot session. Existing usage modes, PM policy, bans and rate limits apply.

Cards are drawn locally with Sharp and vector ranks/suits; no AI/image API or new package is required. A failed image render falls back to the saved text board. Controls include typed alternatives. Restarting a worker or losing an upload does not reset a committed move. Restart/quit/replacement confirmations expire after 60 seconds; old board controls cannot advance a replacement game.

`-solitaire top [1|3] [page]` shows the current chat's persisted top 50, ten players per page. Ranking uses fresh unassisted wins, then the best action count and elapsed time for that result. Hints, undo, replay and Auto finish count as practice. Private-chat results do not appear in group rankings. `-solitaire stats` shows the requesting player's own aggregate results on this bot. No wallet balances or payouts are involved.

Games, original deals, personal/chat statistics and leaderboard indexes use the existing encrypted `GameStore` and configured SQLite/PostgreSQL/MongoDB adapter. Keep the same `AUTH_KEY` and session ID for recovery. No schema migration is needed. Maintenance is lazy-loaded with the game service, checks up to eight records per shared sweep and changes at most one board per pass. Gameplay inactivity expires a board after 30 days; final board/history records become removable after another 30 days while aggregates remain. No per-game timers or process-wide board/image cache are created.

Reboot existing workers through the panel after upgrading so the new trusted dispatcher capability is loaded. The complete rules and integrity/leaderboard contract are in [SOLITARE.md](SOLITARE.md). Local verification and actual WhatsApp delivery are separate checks.

## Logs, usage, and audit

Run `npm start` to see the detailed command cards directly in your terminal, or `npm exec pm2 -- logs project-nayra --raw --lines 100` under PM2. The `[account-name]` label identifies the bot that processed each command. PM2's ecosystem configuration enables colors even though its stdout capture is a pipe; `NO_COLOR=1` or `FORCE_COLOR=0` disables colors. Apply changes to that configuration with `npm exec pm2 -- restart ecosystem.config.cjs --update-env`. No dashboard tab is needed for terminal logging.

Dashboard command entries show the bot, group/PM source, sender name and masked ID, plugin, duration, reply count, and result. Search includes these fields. Session errors stream live, and owners also see control-panel events and errors alongside the selected bot in both history and live updates. Other roles remain limited to their assigned bots and cannot read global panel logs.

Dashboard request failures include the HTTP method and status: rejected requests (4xx) are warnings, while server failures (5xx) remain errors. Raw URLs, query strings, request bodies, and exception messages are omitted.

Host terminals use `LOG_FORMAT=pretty` by default. Color highlights command starts, outcomes, and lifecycle events. Each command appears on one line with its account, chat, masked sender, plugin, and elapsed time when available. Use its `#` request ID to follow YouTube search, metadata, download, and delivery events through the terminal or dashboard. A reply attempt counts a call to the send path. Memory restarts show measured RSS, the configured limit, JavaScript heap usage, and active jobs. The logs also record worker exits, reconnect attempts, and plugin refreshes.

Ordinary conversations, command arguments, quoted text, reply bodies, and raw exception text stay private. Group names reuse cached metadata and fall back to the group ID. Set `LOG_FORMAT=json` for log collectors or `NO_COLOR=1` for plain terminal text. Restart the supervisor after changing host logging settings. `LOG_LEVEL` controls worker and panel logger output.

The live log buffer keeps the latest 1,500 safe structured events in memory. Each browser tab holds at most 500 events and renders at most 250. History is session scoped; reconnecting cannot recover logs already evicted or lost during a supervisor restart. Authentication records, message text, raw QR data, bearer tokens, and raw transport errors are excluded from this stream. Use protected host logging separately if you require durable retention.

Command counters use UTC dates and per-chat processed/failed/rate-limited totals. Only known commands reaching the counted dispatch paths are included; ignored messages and commands rejected by access policies are not traffic analytics. Counters flush every 15 seconds and on clean shutdown. A hard crash can lose the unflushed interval. Pending chat buckets are bounded: excess distinct chats use explicit per-type rollups, and the panel reports events dropped if the buffer cannot retain a new bucket. Stored history is paged, not loaded all at once. No automatic historical retention/deletion policy is configured; plan database retention for your deployment.

Panel mutations write encrypted requested/completed/failed audit events with actor, account, action, and target identifiers. If the initial audit write fails, the mutation is refused. A later audit-write failure may follow an already completed action: refresh state before retrying. The activity view pages one UTC day at a time. Chat commands are governed by their own permissions and safe logs; they are not panel audit events.

Group inventory requires a connected account and is cached for up to 60 seconds; Refresh forces a current membership query. Ban changes bot access only. Leave exits the WhatsApp group after confirmation. Device logout revokes the linked session and deletes its saved authentication records while preserving policies and usage.

## Games dashboard and card gallery

Open **Games** with owner, operator or moderator access and select a connected bot's group. Match cards show current Chess, Tic-tac-toe, Connect Four, and Pokémon matches or invitations. Expired matches are omitted. Refresh to read the latest saved state. This view does not make moves, accept challenges, or change results.

Rankings use Monday-to-Sunday UTC weeks. Group activity counts successfully handled commands associated with a resolved phone identity. Ranked Pokémon scores include settled group wins, losses, and Elo changes. Solitaire keeps Draw 1 and Draw 3 separate and uses its existing unassisted-win rules. Weekly counters start when this version is deployed. Existing group Solitaire all-time standings also appear under **All time**. Rankings and matches stay scoped to the bot and group, and the dashboard uses names or masked aliases.

Open **Gallery** to search a bot's approved cards by title, creator, or numeric tier. Artwork uses the existing approved submissions from the chat card store. Pending or rejected cards stay out of Gallery, and this view cannot submit, approve, buy, or edit cards.

## Community workflows

Open **Workflows** with owner or scoped moderator access. Select a group for scheduled announcements, pending WhatsApp join requests, and the saved answers editor. Submitted reports can be assigned to the signed-in moderator and resolved. Report excerpts are limited to deliberately quoted text, encrypted with the existing session key, and purged after 30 days. Join requests are read live for the selected group and require the linked account to be a WhatsApp admin.

Use your configured prefix for these commands. These examples use `-`.

- `-remind in 2h submit report` in private chat schedules a personal reminder. Use `-remind list` and `-remind cancel <id>` to manage pending reminders.
- `-announce weekly 2027-01-08 19:00 Asia/Kolkata Weekly meetup` schedules a recurring group message. Use `at` for a one-time job or `preview` to check the first delivery without saving. The scheduler skips a nonexistent local time at a clock change and picks the earlier occurrence of an ambiguous local time.
- `-event create 2027-01-08 19:00 Asia/Kolkata Community night --remind` posts an event with an optional 30-minute reminder. Use `-event list`, `-event show <id>`, or `-event rsvp <id> going|maybe|no` when buttons expire or a client does not display them.
- Reply to a group message with `-report <reason>` to send it to the moderation inbox. Group admins can configure `-rules set <text>`, `-faq set <name> <text>`, and `-savedreply set <name> <text>`. Use `remove` to delete a rule or named reply.
- **Usage** shows seven UTC days ending on the selected date and exports a CSV of those aggregate counts.

Scheduled deliveries stay in encrypted storage while the worker is offline. A submission uses a stable WhatsApp message ID. Successful submission records Baileys acceptance, and a worker crash after sending can still lead to a retry. Failed attempts retry twice, and the panel shows the last outcome. The panel hides personal reminder text and recipients.

Run `npm run doctor` for the configured database, active session and prefix, plus FFmpeg and LibreOffice availability. The live session check queries the protected panel API over loopback when available.

### Operator webhook

Set `OPERATOR_WEBHOOK_URL` to a public HTTPS endpoint and `OPERATOR_WEBHOOK_SECRET` to a secret of at least 32 characters. Restart Nayra. Alerts cover account disconnects, terminal scheduled-job failures, reports, and new join requests. The JSON contains an event ID, Unix timestamp, event name, session name, and any opaque job or report identifiers. The receiver should verify `X-Nayra-Signature` as HMAC-SHA256 of `X-Nayra-Timestamp + "." + rawBody`, enforce a timestamp window, and deduplicate by event ID. Webhook attempts are bounded, best-effort, and logged on failure.

### Plugin releases

Run `npm run cli -- plugin preview <name> <https-url>` to check metadata and command collisions without executing the candidate. Review the source and run `npm run cli -- plugin update <name> <https-url> --sha256 <hash> --base <base>` using the preview checksums. Run `npm run cli -- plugin rollback <name>` to switch back. `plugin list` displays the active version, checksum, and recorded source. The same owner-only controls are available in chat via `pluginrelease`. Update and rollback apply to installed single-file plugins and share the codebase across sessions.

## Plugin trust

Single-file Gist/HTTPS plugins run as trusted JavaScript inside each worker. They are not a sandbox. Generic third-party plugin `db` records are encrypted with `AUTH_KEY`, and legacy plaintext records from older versions remain readable and become encrypted on their next write. An owner installing a plugin changes the shared installation for all accounts. Review source and use checksums for known releases; neither timeouts nor role restrictions isolate hostile plugin code from its process.

## Solitaire in a browser

`-solitaire file` sends the game as one self-contained HTML document of about 42 KB. It needs no database, public address, tunnel or extra package, and nothing has to be configured. The file keeps its game and best results in the player's own browser, separate from the saved chat games and their ranking.

`-solitaire web` is optional and opens the saved chat game in a browser instead. Only this command needs `SOLITAIRE_PUBLIC_URL=https://your-nayra-host`, a reachable HTTPS deployment and approval in the same chat.
