// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The deep link to the Jollity chat, built as trinity-user-agents' Android
 *  launcher builds a chat's id. The expected ids were computed with its own
 *  `chatRoomId` (scripts/lib/chat-room-id.mjs, over @noble/hashes) and
 *  `chatIdHex` (scripts/lib/android-emulator.mjs). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chatIdHex, chatRoomId, JOLLITY_ROOM_SOURCE, jollityChatUrl } from "../../src/chain/jollity-chat.ts";
import { NETWORKS } from "../../src/chain/networks.ts";

const PASEO_ROOM = "0xfbb9aa922da9207b07236dd8f93ac9c14b7d38992b3e9da5fafc977706dd5f75";
const PREVIEWNET_ROOM = "0xb73d6ae26c42a342b9773f0a71cafba9c8803a38be088a217b4e8754fbbd018f";

describe("the Jollity chat link", () => {
  it("names the room as the host does: blake2b-256 of the SCALE of (product, product id, source)", () => {
    expect(chatRoomId("dim2.paseo", "jollity")).toBe(PASEO_ROOM);
    expect(chatRoomId("dim2.testnet", "jollity")).toBe(PREVIEWNET_ROOM);
  });

  it("names the chat as the upper-case hex of ChatExtension:<extension>:<room>", () => {
    const id = chatIdHex("ProductBot_dim2.paseo", PASEO_ROOM);
    expect(id).toBe(id.toUpperCase());
    expect(Buffer.from(id, "hex").toString("utf8")).toBe(`ChatExtension:ProductBot_dim2.paseo:${PASEO_ROOM}`);
    expect(id.slice(0, 28)).toBe("43686174457874656E73696F6E3A");
  });

  it("opens the DIM2 product's chat on each network, by its suffix", () => {
    const decode = (url: string) => Buffer.from(new URL(url).searchParams.get("chatId")!, "hex").toString("utf8");
    expect(jollityChatUrl(NETWORKS["paseo-next-v2"])).toMatch(/^polkadotapp:\/\/chat\?chatId=[0-9A-F]+&id=[^&]+&force=true$/);
    expect(decode(jollityChatUrl(NETWORKS["paseo-next-v2"]))).toBe(`ChatExtension:ProductBot_dim2.paseo:${PASEO_ROOM}`);
    expect(decode(jollityChatUrl(NETWORKS.previewnet))).toBe(`ChatExtension:ProductBot_dim2.testnet:${PREVIEWNET_ROOM}`);
  });

  it("carries the same chat for iOS: the bare product id, the room, and force", () => {
    const params = (url: string) => new URL(url).searchParams;
    expect(params(jollityChatUrl(NETWORKS["paseo-next-v2"])).get("id")).toBe(`1:dim2.paseo:${PASEO_ROOM}`);
    expect(params(jollityChatUrl(NETWORKS.previewnet)).get("id")).toBe(`1:dim2.testnet:${PREVIEWNET_ROOM}`);
    expect(params(jollityChatUrl(NETWORKS.previewnet)).get("force")).toBe("true");
  });

  it("uses the product the worker runs in and the room source it registers its room with", () => {
    const state = readFileSync(new URL("../../../../apps/jollity-worker/src/state.ts", import.meta.url), "utf8");
    expect(state).toMatch(new RegExp(`export const ROOM_ID = "${JOLLITY_ROOM_SOURCE}"`));
    const config = readFileSync(new URL("../../../jollity-protocol/src/config.ts", import.meta.url), "utf8");
    const products = [...config.matchAll(/productAccount: "([^"]+)"/g)].map((found) => found[1]);
    expect(products.length).toBeGreaterThan(0);
    for (const product of products) expect(product).toBe("dim2");
  });
});
