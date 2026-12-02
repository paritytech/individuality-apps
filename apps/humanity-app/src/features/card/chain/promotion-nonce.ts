// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { TxPayloadV1 } from "@polkadot-api/tx-creator";
import { fromHex } from "polkadot-api/utils";
import { cachedPipeline } from "@humanity/shared/chain/extension-pipeline.ts";

const pipelineFor = cachedPipeline();

/** Read the nonce the SDK actually put in the transaction at this client's tip. */
export function signedAccountNonce(payload: TxPayloadV1): number {
  const supplied = payload.extensions.find(({ id }) => id === "CheckNonce");
  if (!supplied) throw new Error("Account signature is missing CheckNonce");
  const pipeline = pipelineFor(payload.context.metadata);
  const nonce = pipeline.codec(pipeline.slot("CheckNonce").type)[1](fromHex(supplied.extra));
  if (typeof nonce !== "number" || !Number.isSafeInteger(nonce) || nonce < 0) {
    throw new Error("Invalid account nonce in the signature");
  }
  return nonce;
}
