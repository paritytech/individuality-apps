// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The way to the Jollity chat: the Polkadot room the weekly game's worker
 * keeps, where a newcomer learns the game and joins it.
 *
 * The host opens a chat by its id, `polkadotapp://chat?chatId=<hex>`. The id
 * is the UTF-8 of `ChatExtension:<extension>:<room>`, in upper-case hex,
 * where the extension of a product's bot is `ProductBot_<product id>` and the
 * room is the id the host gives the room the product registers: the
 * blake2b-256 of the SCALE encoding of `("product", product id, source)`, in
 * `0x` hex (`ProductId::chat_room_id` of truapi). As the trinity-user-agents
 * launcher builds it (scripts/launch-android-chat-playground.mjs,
 * scripts/lib/chat-room-id.mjs and `chatIdHex` of
 * scripts/lib/android-emulator.mjs).
 *
 * The worker runs in DIM2's product, `dim2.<suffix>` on each network (the
 * same id `candidateProductDomain` names), and registers its room with the
 * source `jollity` (`ROOM_ID` of apps/jollity-worker/src/state.ts, which the
 * host keys the room on and which never changes). Nothing here names a
 * network's genesis: the suffix is the network's.
 *
 * iOS reads the same chat from other parameters (its `ChatOpenService`):
 * `id=1:<extension>:<room>`, where the extension of a product's bot is the
 * bare product id, and a required `force`, which opens the chat at once. Each
 * host ignores the other's parameters, so one link carries both. The host may
 * still refuse it (`navigateTo` needs the OpenUrl permission for a
 * `polkadotapp://` link).
 */
import { Blake2256, str } from "@polkadot-api/substrate-bindings";
import { candidateProductDomain, type NetworkConfig } from "./networks.ts";

/** The source the Jollity worker registers its chat room with (`ROOM_ID` of apps/jollity-worker/src/state.ts). */
export const JOLLITY_ROOM_SOURCE = "jollity";

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The id the host gives the room `productId` registers with `source`, in `0x` hex. */
export function chatRoomId(productId: string, source: string): string {
  const parts = [str.enc("product"), str.enc(productId), str.enc(source)];
  const preimage = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    preimage.set(part, at);
    at += part.length;
  }
  return `0x${hex(Blake2256(preimage))}`;
}

/** The host's id of a chat: `ChatExtension:<extension>:<room>` in upper-case hex. */
export function chatIdHex(extensionId: string, roomId: string): string {
  return hex(new TextEncoder().encode(`ChatExtension:${extensionId}:${roomId}`)).toUpperCase();
}

/** The deep link that opens the Jollity chat on `network`. */
export function jollityChatUrl(network: NetworkConfig): string {
  const product = candidateProductDomain(network);
  const room = chatRoomId(product, JOLLITY_ROOM_SOURCE);
  return `polkadotapp://chat?chatId=${chatIdHex(`ProductBot_${product}`, room)}&id=1:${product}:${room}&force=true`;
}
