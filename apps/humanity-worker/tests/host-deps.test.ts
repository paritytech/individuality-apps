// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as HumanityUserIdModule from "@humanity/shared/identity/humanity-user-id.ts";

import { createPocketCardDeps } from "../src/host-deps.ts";

const chain = vi.hoisted(() => ({
  read: null as null | (() => Promise<unknown>),
  args: [] as unknown[],
  consumerAtBest: null as null | (() => Promise<unknown>),
  consumerArgs: [] as unknown[],
  identity: { primaryUsername: "erin.dot", username: "erin", isUpgraded: false } as unknown,
  truApi: null as unknown,
  gameAccount: "game-account" as string | null,
  gameAccountOutcome: "resolved" as string,
}));

vi.mock("@humanity/shared/chain/host-api.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getTruApi: () => Promise.resolve(chain.truApi),
}));

vi.mock("@humanity/shared/identity/humanity-user-id.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof HumanityUserIdModule>()),
  resolveHumanityUserId: () => Promise.resolve(chain.identity),
}));

vi.mock("@humanity/shared/airdrops/chain/airdrop-account.ts", () => ({
  resolveAirdropAccount: () => Promise.resolve({ address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY" }),
}));

vi.mock("@humanity/shared/identity/game-account.ts", () => ({
  resolveGameAccountAddress: () => Promise.resolve(chain.gameAccount),
  getGameAccountDiagnostics: () => ({ outcome: chain.gameAccountOutcome }),
}));

vi.mock("@humanity/shared/card/read-humanity-card.ts", () => ({
  readHumanityCard: (args: unknown) => {
    chain.args.push(args);
    return chain.read!();
  },
}));

vi.mock("@humanity/shared/chain/client.ts", () => ({
  getPeopleClient: () =>
    Promise.resolve({
      api: {
        query: {
          Resources: {
            Consumers: {
              getValue: (...args: unknown[]) => {
                chain.consumerArgs.push(args);
                return chain.consumerAtBest!();
              },
            },
          },
        },
      },
    }),
}));

const OWNER = "5Owner";

function card(state: object, { primaryUsername = "erin.dot", upgraded = false } = {}) {
  return {
    kind: "card",
    accountAddress: OWNER,
    primaryUsername,
    state,
    snapshot: { isUpgradedIdentity: upgraded },
  };
}

describe("pocket card face state", () => {
  beforeEach(() => {
    chain.read = null;
    chain.args = [];
    chain.consumerAtBest = () => Promise.resolve(undefined);
    chain.consumerArgs = [];
    chain.identity = { primaryUsername: "erin.dot", username: "erin", isUpgraded: false };
    chain.gameAccount = "game-account";
    chain.gameAccountOutcome = "resolved";
  });

  const resolveFace = () => createPocketCardDeps().resolveFace();

  it("draws a member as a member, with their tenure", async () => {
    chain.read = () => Promise.resolve(card({ stage: "member", atRisk: false, seat: "playing", activeWeeks: 7, tenureGames: 20 }));
    await expect(resolveFace()).resolves.toEqual({
      face: { name: "erin.dot", state: { stage: "member", tenureGames: 20, mark: null } },
      floor: false,
    });
    expect(chain.args).toEqual([
      expect.objectContaining({ gameAccount: "game-account" }),
    ]);
  });

  it("draws a candidate with score and threshold", async () => {
    chain.read = () =>
      Promise.resolve(card({ stage: "candidate", progress: { score: 4, threshold: 10 }, seat: "playing" }));
    await expect(resolveFace()).resolves.toEqual({
      face: { name: "erin.dot", state: { stage: "candidate", score: 4, threshold: 10 } },
      floor: false,
    });
  });

  it("follows a claimed name the host has not caught up with", async () => {
    chain.read = () =>
      Promise.resolve(card({ stage: "member", atRisk: false, seat: "playing", activeWeeks: 7, tenureGames: 20 }, { primaryUsername: "erin", upgraded: true }));
    await expect(resolveFace()).resolves.toEqual({
      face: { name: "erin", state: { stage: "member", tenureGames: 20, mark: null } },
      floor: false,
    });
    expect(chain.consumerArgs).toEqual([]);
  });

  it("draws a name claim as soon as it is in the best block, before finality", async () => {
    chain.read = () => Promise.resolve(card({ stage: "member", atRisk: false, seat: "playing", activeWeeks: 7, tenureGames: 20 }));
    chain.consumerAtBest = () =>
      Promise.resolve({ full_username: new TextEncoder().encode("erinfull") });
    await expect(resolveFace()).resolves.toEqual({
      face: { name: "erinfull.dot", state: { stage: "member", tenureGames: 20, mark: null } },
      floor: false,
    });
    expect(chain.consumerArgs).toEqual([[OWNER, { at: "best" }]]);
  });

  it("keeps the finalized name when the best-block read fails", async () => {
    chain.read = () => Promise.resolve(card({ stage: "member", atRisk: false, seat: "playing", activeWeeks: 7, tenureGames: 20 }));
    chain.consumerAtBest = () => Promise.reject(new Error("rpc down"));
    await expect(resolveFace()).resolves.toEqual({
      face: { name: "erin.dot", state: { stage: "member", tenureGames: 20, mark: null } },
      floor: false,
    });
  });

  it("draws a failed read as a floor, with no face", async () => {
    chain.read = () => Promise.reject(new Error("rpc down"));
    await expect(resolveFace()).resolves.toEqual({ face: null, floor: true });
  });

  it("draws an unavailable account as a card not set up", async () => {
    chain.gameAccount = null;
    chain.gameAccountOutcome = "null-answer";
    chain.read = () => Promise.resolve({ kind: "account-unavailable" });
    await expect(resolveFace()).resolves.toEqual({ face: null, floor: false });
  });

  it.each(["timeout", "threw"])("draws a game account %s as a floor, not a card not set up", async (outcome) => {
    chain.gameAccount = null;
    chain.gameAccountOutcome = outcome;
    chain.read = () => Promise.resolve({ kind: "account-unavailable" });
    await expect(resolveFace()).resolves.toEqual({ face: null, floor: true });
  });

  it("draws a person who has not shared who they are as a card not set up", async () => {
    chain.identity = null;
    chain.read = () => Promise.reject(new Error("never read without an identity"));
    await expect(resolveFace()).resolves.toEqual({ face: null, floor: false });
  });
});

describe("materials fallback reports", () => {
  type Observer = { next: (report: unknown) => void; error: (error: unknown) => void };
  let observer: Observer | null;
  let unsubscribed: boolean;

  beforeEach(() => {
    observer = null;
    unsubscribed = false;
    chain.truApi = {
      renderer: {
        failureSubscribe: () => ({
          subscribe: (next: Observer) => {
            observer = next;
            return { unsubscribe: () => (unsubscribed = true) };
          },
        }),
      },
    };
  });

  const listen = (onFallback: (report: unknown) => void) => createPocketCardDeps().materials!.fallbacks!(onFallback);

  it("passes the host's reports on, and unsubscribes when stopped", async () => {
    const reports: unknown[] = [];
    const stop = listen((report) => reports.push(report));
    await vi.waitFor(() => expect(observer).not.toBeNull());
    observer!.next({ context: { tag: "PocketCard", value: { cardId: "humanity" } }, reason: "NotFound" });
    expect(reports).toHaveLength(1);
    stop();
    expect(unsubscribed).toBe(true);
  });

  it("never subscribes when stopped before the host answers", async () => {
    const stop = listen(() => undefined);
    stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(observer).toBeNull();
  });

  it("treats a host without the stream as one with no reports", async () => {
    chain.truApi = { renderer: {} };
    const reports: unknown[] = [];
    const stop = listen((report) => reports.push(report));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reports).toEqual([]);
    stop();
  });

  it("treats a stream that errors as no reports", async () => {
    const reports: unknown[] = [];
    listen((report) => reports.push(report));
    await vi.waitFor(() => expect(observer).not.toBeNull());
    observer!.error(new Error("unknown request"));
    expect(reports).toEqual([]);
  });
});
