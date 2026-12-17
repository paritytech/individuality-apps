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
    ["ILL_JOIN_AGAIN", words.ILL_JOIN_AGAIN, chat.ILL_JOIN_AGAIN],
    ["STARTS_AT", words.STARTS_AT, chat.STARTS_AT],
    ["TODAY", words.TODAY, chat.TODAY],
    ["GOING", words.GOING, chat.GOING],
    ["LIVE_NOW", words.LIVE_NOW, chat.LIVE_NOW],
    ["START_PLAYING", words.START_PLAYING, chat.START_PLAYING],
    ["SKIPPING", words.SKIPPING, chat.SKIPPING],
    ["PLAY_AFTER_ALL", words.PLAY_AFTER_ALL, chat.PLAY_AFTER_ALL],
    ["PLAYERS_GOING", words.PLAYERS_GOING, chat.PLAYERS_GOING],
    ["PLAYERS_PLAYING", words.PLAYERS_PLAYING, chat.PLAYERS_PLAYING],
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
    expect(ascii(words.ILL_JOIN_AGAIN)).toBe("I'll join again");
    expect(ascii(words.GOING)).toBe("You're going");
    expect(words.SKIPPING).toBe("Skipping this game");
    expect(words.STARTS_AT).toBe("Starts at");
    expect(words.START_PLAYING).toBe("Start playing");
  });

  it("says nothing of a countdown or of an opt-out on the block", () => {
    const said = Object.keys(words);
    for (const gone of ["SEE_YOU_SOON", "LEFT_TO_JOIN", "OPTED_OUT", "OPT_BACK_IN"]) {
      expect(said).not.toContain(gone);
      expect(Object.keys(chat)).not.toContain(gone);
    }
  });

  it("curls only apostrophes", () => {
    for (const line of Object.values(words)) expect(line).toMatch(/^[\x20-\x7e’]+$/);
  });
});
