// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** Whether the game the home holds was read since this mount: the automatic
 *  restore is handed no game until it was, so one hydrated from storage, days
 *  old, never decides that no sign-up window is open. */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ game: vi.fn() }));

vi.mock("@features/card/hooks/use-humanity-card.ts", () => ({ useHumanityCard: () => ({ data: undefined, signedInAt: 0 }) }));
vi.mock("@features/debug/use-debug-card-override.ts", () => ({ useDebugCardOverride: (card: unknown) => card }));
vi.mock("@features/card/hooks/use-game-registration.ts", () => ({ useGameRegistration: () => ({ data: null, dataUpdatedAt: Date.now(), errorUpdatedAt: 0 }) }));
vi.mock("@features/card/hooks/use-current-game.ts", () => ({ useCurrentGame: mocks.game }));

import { useWeeklyGameData } from "@features/card/hooks/use-weekly-game-data.ts";
import { resetForegroundSessionForTests } from "@shared/session/foreground-session.ts";

const BETWEEN = { kind: "no-game", gameIndex: 6, nextGame: null };
const query = (overrides: object) => ({ data: BETWEEN, error: null, isPending: false, dataUpdatedAt: 0, errorUpdatedAt: 0, isFetchedAfterMount: false, ...overrides });

beforeEach(() => resetForegroundSessionForTests());

describe("useWeeklyGameData, whether the game was read since this mount", () => {
  it("is not fresh for a game hydrated from storage, however whole it looks", () => {
    mocks.game.mockReturnValue(query({ dataUpdatedAt: Date.now() - 3 * 86_400_000 }));
    const { result } = renderHook(() => useWeeklyGameData(true));
    expect(result.current.gameQuery).toMatchObject({ data: BETWEEN, fresh: false });
  });

  it("is not fresh when the only read since the mount failed, and the stored game is still held", () => {
    mocks.game.mockReturnValue(query({ dataUpdatedAt: Date.now() - 3 * 86_400_000, errorUpdatedAt: Date.now() + 1, isFetchedAfterMount: true }));
    expect(renderHook(() => useWeeklyGameData(true)).result.current.gameQuery.fresh).toBe(false);
  });

  it("is fresh once a read of this mount landed", () => {
    mocks.game.mockReturnValue(query({ dataUpdatedAt: Date.now() + 1, isFetchedAfterMount: true }));
    expect(renderHook(() => useWeeklyGameData(true)).result.current.gameQuery.fresh).toBe(true);
  });
});
