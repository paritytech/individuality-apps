// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it, vi } from "vitest";
import { MATERIAL_IDS } from "../src/material-ids.ts";
import { watchMaterialSupport } from "../src/material-support.ts";

const { getTruApi } = vi.hoisted(() => ({ getTruApi: vi.fn() }));
vi.mock("@humanity/shared/chain/host-api.ts", () => ({ getTruApi }));

interface Observer<T> {
  next(value: T): void;
  error(error: Error): void;
  complete(): void;
}

function stream<T>() {
  let observer: Observer<T> | undefined;
  const unsubscribe = vi.fn();
  return {
    subscribe(next: Observer<T>) { observer = next; return { unsubscribe }; },
    emit(value: T) { observer?.next(value); },
    interrupt() { observer?.error(new Error("closed")); },
    unsubscribe,
  };
}
function host(supported: boolean) {
  const failures = stream<{ context: { tag: string; value: { cardId: string } }; node: number; material?: string; reason: string }>();
  const themes = stream<{ variant: string }>();
  const featureSupported = vi.fn(async () => ({ isOk: () => true, value: { supported } }));
  getTruApi.mockResolvedValue({
    system: { featureSupported }, renderer: { failureSubscribe: () => failures }, theme: { subscribe: () => themes },
  });
  return { failures, themes, featureSupported };
}

it("only enables material faces after the v1 capability succeeds", async () => {
  const { themes, featureSupported } = host(false);
  const draw = vi.fn();
  const stop = watchMaterialSupport(draw);
  await vi.waitFor(() => expect(featureSupported).toHaveBeenCalledWith({ tag: "Materials", value: { formatVersion: 1, features: [] } }));
  themes.emit({ variant: "Light" });
  expect(draw).not.toHaveBeenCalled();
  stop();
});

it.each([undefined, MATERIAL_IDS.raised])("restores plain after this card's failed node or layer (%s)", async (material) => {
  const { failures, themes, featureSupported } = host(true);
  const draw = vi.fn();
  const stop = watchMaterialSupport(draw);
  await vi.waitFor(() => expect(featureSupported).toHaveBeenCalled());
  themes.emit({ variant: "Dark" });
  const failure = { context: { tag: "PocketCard", value: { cardId: "other" } }, node: 1, material, reason: "NotFound" };
  failures.emit(failure);
  expect(draw.mock.calls).toEqual([["BgSurfaceMain"]]);
  themes.emit({ variant: "Light" });
  failures.emit({ ...failure, context: { tag: "PocketCard", value: { cardId: "humanity" } } });
  themes.emit({ variant: "Dark" });
  expect(draw.mock.calls).toEqual([["BgSurfaceMain"], ["FgPrimary"], [null]]);
  stop();
  expect(failures.unsubscribe).toHaveBeenCalledOnce();
  expect(themes.unsubscribe).toHaveBeenCalledOnce();
});

it("restores plain when the failure subscription is interrupted", async () => {
  const { failures, themes, featureSupported } = host(true);
  const draw = vi.fn();
  const stop = watchMaterialSupport(draw);
  await vi.waitFor(() => expect(featureSupported).toHaveBeenCalled());
  themes.emit({ variant: "Light" });
  failures.interrupt();
  expect(draw.mock.calls).toEqual([["BgSurfaceMain"], ["FgPrimary"], [null]]);
  stop();
});

it("never subscribes or draws after the card was released during the probe", async () => {
  const { themes, featureSupported } = host(true);
  const draw = vi.fn();
  watchMaterialSupport(draw)();
  await Promise.resolve();
  themes.emit({ variant: "Dark" });
  expect(featureSupported).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
});
