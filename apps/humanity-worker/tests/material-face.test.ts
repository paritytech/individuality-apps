// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it, vi } from "vitest";
import { faceStatusLabel, type PocketFaceState } from "@humanity/shared/pocket/humanity-face.ts";
import type { RendererNode } from "@humanity/shared/renderer/index.ts";
import { materialFace } from "../src/material-face.ts";
import { MATERIAL_IDS } from "../src/material-ids.ts";

type Draw = (send: (tree: RendererNode) => void) => Promise<() => void>;
const surface = vi.hoisted(() => ({ draw: null as Draw | null, fail: () => {} }));
vi.mock("@humanity/shared/chain/host-api.ts", () => ({
  getPocketManager: async () => ({
    drawCard: (_id: string, draw: Draw) => { surface.draw = draw; return { unsubscribe() {} }; },
  }),
  getTruApi: async () => ({
    system: { featureSupported: async () => ({ isOk: () => true, value: { supported: true } }) },
    renderer: { failureSubscribe: () => ({
      subscribe(listener: { error(error: Error): void }) {
        surface.fail = () => listener.error(new Error("interrupted"));
        return { unsubscribe() {} };
      },
    }) },
    theme: { subscribe: () => ({ subscribe: () => ({ unsubscribe() {} }) }) },
  }),
}));
vi.mock("@humanity/shared/pocket/pocket-face-hint.ts", () => ({
  readPocketFaceHint: async () => null, writePocketFaceHint: async () => {},
}));
vi.mock("@humanity/shared/pocket/pocket-last-fill.ts", () => ({
  readLastFill: async () => null, writeLastFill: async () => {},
}));

function nodes(root: RendererNode): RendererNode[] {
  return root.value && "children" in root.value ? [root, ...root.value.children.flatMap(nodes)] : [root];
}

const cases: [PocketFaceState, string[]][] = [
  [{ kind: "devicehood" }, [MATERIAL_IDS.paper, MATERIAL_IDS.raised, MATERIAL_IDS.print]],
  [{ kind: "candidate", score: 2, threshold: 7 }, [
    MATERIAL_IDS.paper, MATERIAL_IDS.raised, MATERIAL_IDS.raised, MATERIAL_IDS.print, MATERIAL_IDS.strip,
  ]],
  [{ kind: "not-enrolled" }, []], [{ kind: "membership-ready", weeks: 2 }, []],
  [{ kind: "member", weeks: 82 }, []], [{ kind: "caution", misses: 2, allowedMisses: 4 }, []],
  [{ kind: "suspended" }, []],
];
it.each(cases)("draws the assigned finish and the resolved identity for %j", (state, ids) => {
  const name = "test-person.15";
  const face = materialFace({ name, state }, "FgPrimary");
  if (!ids.length) {
    expect(face).toBeNull();
    return;
  }
  if (!face) throw new Error("Missing material face");
  const tree = nodes(face);
  expect(tree.flatMap(n => n.tag === "Materials" ? n.value.props.layers.map(l => l.material) : [])).toEqual(ids);
  expect(tree.flatMap(n => n.tag === "String" ? [n.value.text] : [])).toEqual([name, faceStatusLabel(state)]);
  const surface = tree.find(n => n.tag === "Materials");
  if (surface?.tag !== "Materials") throw new Error("Missing material surface");
  expect(surface.value.children.flatMap(nodes).filter(n => n.tag === "Image")).toHaveLength(3);
  for (const n of tree) {
    if (n.tag === "Text") expect(n.value.props.color).toBe("FgPrimary");
    if (n.tag !== "Materials") continue;
    for (const layer of n.value.props.layers) {
      for (const arg of layer.args) {
        if (typeof arg.value === "object" && "tag" in arg.value && arg.value.tag === "Source") {
          expect(arg.value.value).toMatchObject({ tag: "Inline", value: expect.stringMatching(/^0x89504e47/) });
        }
      }
    }
  }
});

it("redraws the current resolved face exactly as the plain renderer after a material failure", async () => {
  const state = { kind: "devicehood" } as const;
  const face = { name: "test-person.15", state };
  const { humanityFace } = await import("@humanity/shared/pocket/humanity-face.ts");
  const card = await import("../src/pocket-card.ts");
  const sent: RendererNode[] = [];
  const send = (tree: RendererNode) => { sent.push(tree); };
  const renderer = card.createPocketCardRenderer({ resolveFace: async () => ({ face, floor: false }) });
  await renderer.start();
  if (!surface.draw) throw new Error("Card was not registered");
  const release = await surface.draw(send);
  try {
    expect(sent[0]).toEqual(humanityFace(face));
    await vi.waitFor(() => expect(sent.at(-1)).toEqual(materialFace(face, "BgSurfaceMain")));
    surface.fail();
    expect(sent.at(-1)).toEqual(humanityFace(face));
  } finally {
    release();
    renderer.stop();
  }
});
