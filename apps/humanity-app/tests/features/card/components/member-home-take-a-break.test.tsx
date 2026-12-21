// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's quiet line under the next game, outside the block: shown for a
 *  player who takes part or skips a game, and for no one else; its panel
 *  draws as many of the next games as the runtime's absence policy says, and
 *  the home makes room for it while it is open. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Participation } from "@individuality/shared-records";

// Motion reads the frame clock when it loads, so the fake one goes in first.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});

import { MemberHomeScreen } from "@features/card/components/MemberHomeScreen.tsx";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import type { CurrentGameResult } from "@features/card/domain/current-game.ts";
import { OPT_OUT, nextGamesLabel } from "@features/card/domain/take-a-break.ts";
import type { ParticipationControl } from "@features/card/hooks/use-participation.ts";
import { useDebugStore } from "@features/debug/debug-store.ts";

vi.mock("@features/card/hooks/use-register-for-game.ts", () => ({
  useRegisterForGame: () => ({ register: () => undefined, registering: false, registeringLabel: null, error: null }),
}));
vi.mock("qrcode", () => ({ toDataURL: () => Promise.resolve("data:image/png;base64,QR") }));

const MEMBER: HumanityCardState = { kind: "member", activeWeeks: 4, lastAttendedGame: 42, attendanceHistory: 0xff, window: 8, tenureGames: 4 };
const CAUTION: HumanityCardState = { kind: "caution", activeWeeks: 0, misses: 4, allowedMisses: 4, window: 8, lastAttendedGame: 38, attendanceHistory: 0x0f, tenureGames: 4 };

const NOW = Math.floor(Date.now() / 1000);
const GAME: CurrentGameResult = {
  kind: "game",
  gameIndex: 7,
  gameDateSeconds: NOW + 7 * 86_400,
  registrationEndsSeconds: NOW + 3 * 3_600,
  playEndsSeconds: NOW + 7 * 86_400 + 300,
  airdropsScheduled: 1,
  phase: { label: "registration", nextDeadlineSeconds: NOW + 3 * 3_600, secondsRemaining: 3 * 3_600 },
  registered: true,
  liteSignUp: null,
};

beforeEach(() => {
  useDebugStore.setState({ cardHidden: true });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function home(standing: Participation, options: { state?: HumanityCardState; policy?: { allowedMisses: number } | null } = {}) {
  const participation: ParticipationControl = { standing, act: vi.fn(), acting: false, error: null };
  const view = render(
    <MemberHomeScreen
      state={options.state ?? MEMBER}
      accountAddress="5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
      game={GAME}
      gamePending={false}
      gameUnavailable={false}
      onOpenPrize={() => undefined}
      dailyPrizeAvailable
      participation={participation}
      absencePolicy={options.policy}
    />,
  );
  return { view, participation };
}

describe("the quiet line under the next game", () => {
  it.each<[string, Participation, boolean]>([
    ["takes part", { state: "taking-part", game: "registered" }, true],
    ["skips the next game", { state: "skipping" }, true],
    ["skips the next game while on its list", { state: "skipping-held" }, true],
    ["opted out", { state: "opted-out" }, false],
    ["opted out while on the list", { state: "opted-out-held" }, false],
    ["is new", { state: "new" }, false],
    ["is not read yet", { state: "unknown" }, false],
  ])("for a player who %s: %s", (_case, standing, shown) => {
    const { view } = home(standing);
    expect(view.queryByRole("button", { name: OPT_OUT }) != null).toBe(shown);
  });

  it("sits beneath the block, centred, outside it", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    const link = view.getByRole("button", { name: OPT_OUT });
    expect(link.closest("section.game-block")).toBeNull();
    const row = link.closest(".take-break");
    expect(row?.previousElementSibling?.matches("section.game-block")).toBe(true);
  });

  it("turns the block itself into the question, and back, with no second block under it", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    const block = view.container.querySelector("section.game-block");
    const panel = view.container.querySelector(".break-panel");
    expect(panel?.closest("section.game-block")).toBe(block);
    const [gameFace, panelFace] = Array.from(block?.querySelectorAll(".tray-face") ?? []);
    expect(gameFace.hasAttribute("inert")).toBe(false);
    expect(panelFace.hasAttribute("inert")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    expect(gameFace.hasAttribute("inert")).toBe(true);
    expect(panelFace.hasAttribute("inert")).toBe(false);
    expect(view.container.querySelector(".break-panel.card-block")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Keep playing" }));
    expect(gameFace.hasAttribute("inert")).toBe(false);
    expect(panelFace.hasAttribute("inert")).toBe(true);
  });

  it("makes room while its panel is open, and takes the blocks below it out of reach", async () => {
    const { view } = home({ state: "taking-part", game: "registered" }, { policy: { allowedMisses: 5 } });
    const column = view.getByTestId("humanity-home");
    const tile = view.getByRole("button", { name: /Win a dollar today/ });
    expect(column.classList.contains("is-asking")).toBe(false);
    fireEvent.click(view.getByRole("button", { name: OPT_OUT }));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(column.classList.contains("is-asking")).toBe(true);
    expect(tile.hasAttribute("inert")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Keep playing" }));
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(column.classList.contains("is-asking")).toBe(false);
    expect(tile.hasAttribute("inert")).toBe(false);
  });

  it("draws one more of the next games than the runtime's allowed misses", () => {
    const { view } = home({ state: "taking-part", game: "registered" }, { policy: { allowedMisses: 5 } });
    expect(view.getByTestId("break-games").querySelectorAll(".break-game")).toHaveLength(6);
    expect(view.container.textContent).toContain(nextGamesLabel(6));
  });

  it("takes a cautioned card's own policy when the home is given none", () => {
    const { view } = home({ state: "taking-part", game: "registered" }, { state: CAUTION });
    expect(view.getByTestId("break-games").querySelectorAll(".break-game")).toHaveLength(5);
  });

  it("draws none without a policy", () => {
    const { view } = home({ state: "taking-part", game: "registered" });
    expect(view.queryByTestId("break-games")).toBeNull();
  });
});
