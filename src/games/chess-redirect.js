// WhatsApp -chess replies with the website link instead of starting a group match.
import { BoardGames } from "./board.js";

const handle = BoardGames.prototype.handle;
BoardGames.prototype.handle = async function (c) {
  if (c.command !== "chess") return handle.call(this, c);
  const { CHESS_SITE_URL, CODESPACE_NAME } = process.env;
  const url = CHESS_SITE_URL ||
    (CODESPACE_NAME ? `https://${CODESPACE_NAME}-8080.app.github.dev/chess` : "");
  return { text: url ? `♟️ Play chess on Webway:\n${url}` : "The chess site address isn’t set yet." };
};
