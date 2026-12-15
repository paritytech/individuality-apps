// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A client with its own tip and controllable nonce read for the installed SDK signer. */
import { readFileSync } from "node:fs";
import { defer, of } from "rxjs";
import { toHex } from "polkadot-api/utils";
import type { CommonSignerTxCreator } from "@polkadot-api/signers-common";
import type { TxPayloadV1 } from "@polkadot-api/tx-creator";
import { withScoreParticipant } from "@parity/product-sdk-individuality";

const metadata = toHex(readFileSync("../../packages/humanity-shared/.papi/metadata/people.scale"));
const genesisHash = "0x" + "11".repeat(32);

export function signAtTip(signer: CommonSignerTxCreator, number: number, readNonce: () => Promise<number>, participant = true) {
  const hash = "0x" + number.toString(16).padStart(64, "0");
  const tip = { hash, number, parent: genesisHash };
  const payload: TxPayloadV1 = {
    version: 1, signer: null, callData: "0x3803", txExtVersion: null, extensions: [],
    context: { metadata, token: null, bestBlockHeight: number, bestBlockHash: hash, genesisHash },
  };
  const create = participant ? withScoreParticipant(signer) : signer;
  return create(payload, {}, {
    blocks: of({ type: "finalized", finalized: tip, tips: [tip] }),
    call: () => defer(async () => Uint8Array.of(await readNonce(), 0, 0, 0)),
    hasher: () => { throw new Error("Unexpected hash request"); },
  }, false);
}
