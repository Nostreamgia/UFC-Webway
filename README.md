<p align="center">
  <img src="assets/Firefly (5).png" alt="Webway" width="360">
</p>

<h1 align="center">Webway</h1>

<p align="center"><strong>Part of the ONE Ecosystem, for the United Friends Community.</strong></p>

> [!WARNING]
> **Webway is in development and is not production ready.** Features can break, and accounts, balances or saved data may be reset.

## What is Webway?

Webway is intended to be one unified ecosystem across all UFC groups, websites and our Minecraft server: one community, one identity and one wallet, wherever you play.

## Public Release?
Webway is only exclusive to the UFC & is built that way, a public version isn't planned as it is in **very early development** & many things will depend on how it's development & usage philosophy evolves (how it might work around with other communities)

## Where things stand

| Part | Status |
|---|---|
| WhatsApp bot | In development |
| Web chat and chess against a computer | In development (beta) |
| Economy in ₹, mini games and pets | In development |
| Shared wallet service | Early prototype, not yet connected to the bot |
| Minecraft plugin (Paper, with Geyser players in mind) | Early prototype, untested |
| Account linking across platforms | Planned |
| Websites across the ecosystem | Planned |

## The goal

```
UFC groups ──┐
UFC websites ┼── Webway (accounts, wallet, progress)
Minecraft ───┘
```

The Minecraft server should stay playable even when WhatsApp, a website or the shared service is offline.

## Run it for development

You need Node.js 24 or newer.

```sh
bash start.sh   # website, on port 8080
npm start       # WhatsApp bot, in a second terminal
```

WhatsApp is connected through an unofficial library, so a linked number can be restricted or banned. Use a spare number.

Never commit `.env`, `data/`, database files or pairing codes. This repository contains trial fonts inside the web pages, so keep it private and do not deploy them publicly.

## Credits and licenses

Webway is built on [Project Nayra](https://github.com/FantoX/Nayra-MD) by [FantoX](https://github.com/FantoX), used under the [MIT License](LICENSE).

Third-party code, data and artwork keep their own terms, including the [Pokémon data license](assets/pokemon-data.LICENSE.txt) and [emoji licenses](assets/quote-emoji.LICENSE.txt). Pokémon names and artwork, and Mazoku card artwork, belong to their respective owners. Webway is not affiliated with them, WhatsApp, Meta, Mojang or Microsoft.
