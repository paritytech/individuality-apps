// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The weekly game block says what the Jollity chat's next-game card says
 *  (apps/jollity-worker/src/card/copy.ts), word for word, so a player who
 *  sees both reads one game. The chat stays ASCII; the block may curl its
 *  apostrophes and nothing else. */
import { describe, expect, it } from "vitest";

import * as chat from "../../../../../jollity-worker/src/card/copy.ts";
import * as words from "@features/card/domain/weekly-game-words.ts";
import { OPT_OUT } from "@features/card/domain/take-a-break.ts";

/** The block's words with the chat's straight apostrophes. */
const ascii = (line: string) => line.replace(/’/g, "'");

describe("the weekly game block's words", () => {
  it.each<[string, string, string]>([
    ["NEXT_GAME", words.NEXT_GAME, chat.NEXT_GAME],
    ["ILL_BE_THERE", words.ILL_BE_THERE, chat.ILL_BE_THERE],
    ["OPENING_SOON", words.OPENING_SOON, chat.OPENING_SOON],
    ["SEE_YOU_SOON", words.SEE_YOU_SOON, chat.SEE_YOU_SOON],
    ["LEFT_TO_JOIN", words.LEFT_TO_JOIN, chat.LEFT_TO_JOIN],
    ["LIVE_NOW", words.LIVE_NOW, chat.LIVE_NOW],
    ["START_PLAYING", words.START_PLAYING, chat.START_PLAYING],
    ["SKIPPING", words.SKIPPING, chat.SKIPPING],
    ["OPTED_OUT", words.OPTED_OUT, chat.OPTED_OUT],
    ["PLAY_AFTER_ALL", words.PLAY_AFTER_ALL, chat.PLAY_AFTER_ALL],
    ["OPT_BACK_IN", words.OPT_BACK_IN, chat.OPT_BACK_IN],
    ["REGISTRATION_CLOSED", words.REGISTRATION_CLOSED, chat.REGISTRATION_CLOSED],
    ["REGISTRATION_CLOSED_NOTICE", words.REGISTRATION_CLOSED_NOTICE, chat.REGISTRATION_CLOSED_NOTICE],
    ["GAME_CANCELLED", words.GAME_CANCELLED, chat.GAME_CANCELLED],
    ["GAME_ENDED", words.GAME_ENDED, chat.GAME_ENDED],
    ["MISSED", words.MISSED, chat.MISSED],
    ["VOTES_COMING", words.VOTES_COMING, chat.VOTES_COMING],
    // the quiet line beneath the block, which take-a-break.ts keeps
    ["OPT_OUT", OPT_OUT, chat.OPT_OUT],
  ])("says %s as the chat card does", (_name, block, card) => {
    expect(ascii(block)).toBe(card);
  });

  it("keeps the literal words, should the chat's file move", () => {
    expect(ascii(words.ILL_BE_THERE)).toBe("I'll be there");
    expect(words.SEE_YOU_SOON).toBe("See you soon - the next game is at");
    expect(ascii(words.SKIPPING)).toBe("You're skipping this game.");
    expect(ascii(words.OPTED_OUT)).toBe("You've opted out.");
    expect(words.START_PLAYING).toBe("Start playing");
  });

  it("curls only apostrophes", () => {
    for (const line of Object.values(words)) expect(line).toMatch(/^[\x20-\x7e’]+$/);
  });
});
