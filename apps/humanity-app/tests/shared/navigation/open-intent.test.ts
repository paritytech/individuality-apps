// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The Pocket card's links open the page to the scratch or, from the chat
 *  card's Opt out, to the weekly games: each read once and taken out of the
 *  address bar. */
import { afterEach, describe, expect, it } from "vitest";

import {
  __resetOpenScratchIntentForTests,
  openGamesPending,
  openScratchPending,
  settleOpenGames,
} from "@shared/navigation/open-scratch-intent.ts";

function load(search: string) {
  window.history.replaceState(null, "", `/${search}#/`);
  __resetOpenScratchIntentForTests();
}

afterEach(() => load(""));

describe("the open intent", () => {
  it("opens the weekly games for open=games, once, and takes it out of the address", () => {
    load("?card=humanity&open=games");
    expect(openScratchPending()).toBe(false);
    expect(openGamesPending()).toBe(true);
    expect(window.location.search).toBe("?card=humanity");
    expect(window.location.hash).toBe("#/");
    settleOpenGames();
    expect(openGamesPending()).toBe(false);
  });

  it("takes the chat's per-tap value out with open=games", () => {
    load("?card=humanity&open=games&tap=mjz3k2");
    expect(openGamesPending()).toBe(true);
    expect(window.location.search).toBe("?card=humanity");
  });

  it("keeps the scratch link as it was", () => {
    load("?card=humanity&open=scratch");
    expect(openGamesPending()).toBe(false);
    expect(openScratchPending()).toBe(true);
    settleOpenGames();
    expect(openScratchPending()).toBe(true);
  });

  it("leaves a value it does not know where it is", () => {
    load("?card=humanity&open=later");
    expect(openGamesPending()).toBe(false);
    expect(openScratchPending()).toBe(false);
    expect(window.location.search).toBe("?card=humanity&open=later");
  });
});
