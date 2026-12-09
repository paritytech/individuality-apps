// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Publish, or clear, a person's avatar with `@parity/product-sdk/profile`,
 * in the order the host core's own publisher makes the calls.
 *
 * The record on chain is one value, so every change is read, change, write
 * back. The SDK prepares; this file signs, pays and submits.
 */
import { submitAndWatch, type SubmittableTransaction } from "@parity/product-sdk-tx";
import {
  getProfileRecord,
  prepareSetProfile,
  profileAvatar,
  rewriteProfileRecord,
  submitAvatar,
  verifyPublishedProfile,
  type ProfilePatch,
} from "@parity/product-sdk/profile";

import { getPreimageManager } from "@humanity/shared/chain/host-api.ts";
import { ensureIdentityFunded } from "./funding.ts";
import type { ProfileOwner } from "./owner.ts";
import { profileChain, type ProfileChain } from "./runtime.ts";

export type PublishStep = "read" | "fund" | "prepare" | "upload" | "recheck" | "submit" | "verify";

/** What the editor says while a step runs. */
export const PUBLISH_STEP_LABELS: Record<PublishStep, string> = {
  read: "Reading your profile",
  fund: "Getting ready to publish",
  prepare: "Preparing the update",
  upload: "Uploading your photo",
  recheck: "Checking your profile",
  submit: "Publishing",
  verify: "Confirming",
};

export type PublishOutcome =
  /** `cid` is the published avatar's, or null when it was taken down. */
  | { readonly ok: true; readonly cid: string | null }
  | { readonly ok: false; readonly step: PublishStep; readonly message: string };

export interface PublishOptions {
  readonly owner: ProfileOwner;
  /** The new avatar's bytes, or `null` to take it down. */
  readonly image: Uint8Array | null;
  readonly onStep?: (step: PublishStep) => void;
}

export async function publishAvatar({ owner, image, onStep }: PublishOptions): Promise<PublishOutcome> {
  const { runtime } = await profileChain();
  const fail = (step: PublishStep, message: string): PublishOutcome => ({ ok: false, step, message });
  // Reads take no origin; only the prepare does.
  const reads = { runtime };

  // The live text, "" for none. A write starts from the text, not a decoded
  // profile, so entries this app does not understand are carried untouched.
  onStep?.("read");
  const live = await getProfileRecord(owner.label, reads);
  if (!live.ok) return fail("read", live.error.message);

  let patch: ProfilePatch;
  let cid: string | null = null;
  if (image) {
    const avatar = profileAvatar(image);
    if (!avatar.ok) return fail("read", avatar.error.message);
    patch = { avatar: avatar.value };
    cid = avatar.value.cid;
  } else {
    patch = { avatar: null };
  }
  // A live record that is not a profile is refused, never overwritten.
  const text = rewriteProfileRecord(live.value, patch);
  if (!text.ok) return fail("read", text.error.message);

  // The identity account pays the fee and the record's storage deposit in
  // PGAS, from a host allowance on that same account.
  onStep?.("fund");
  try {
    await ensureIdentityFunded(owner);
  } catch (error) {
    return fail("fund", error instanceof Error ? error.message : String(error));
  }

  // Sized by a dry-run as the owner: a signer the registry does not authorise
  // for the name fails here, before anything is signed or uploaded.
  onStep?.("prepare");
  const prepared = await prepareSetProfile(owner.label, text.value, { ...reads, origin: owner.address });
  if (!prepared.ok) return fail("prepare", prepared.error.message);

  // The bytes only now, so a write that would fail spends no Bulletin allowance.
  if (image) {
    onStep?.("upload");
    const manager = await getPreimageManager();
    if (manager == null) return fail("upload", "The host cannot store the photo.");
    const stored = await submitAvatar(image, manager);
    if (!stored.ok) {
      return fail(
        "upload",
        stored.error.reason === "Timeout"
          ? "The upload was not confirmed in time. Trying again is safe."
          : stored.error.message,
      );
    }
  }

  // `setText` has no compare-and-swap: if another writer changed the record
  // since the first read, submitting would erase their change.
  onStep?.("recheck");
  const again = await getProfileRecord(owner.label, reads);
  if (!again.ok) return fail("recheck", again.error.message);
  if (again.value !== live.value) return fail("recheck", "Your profile changed meanwhile. Try again.");

  onStep?.("submit");
  let call: SubmittableTransaction;
  try {
    call = await withPeakStorageDeposit(prepared.value.call, runtime, owner.address);
  } catch (error) {
    return fail("submit", error instanceof Error ? error.message : String(error));
  }
  const sent = await submitAndWatch(call, owner.signer);
  if (!sent.ok) return fail("submit", sent.error.message);

  // A call can be included without being applied.
  onStep?.("verify");
  const published = await verifyPublishedProfile(owner.label, prepared.value.text, reads);
  if (!published.ok) return fail("verify", published.error.message);
  if (!published.value) return fail("verify", "The update was included, but your profile did not change.");

  return { ok: true, cid };
}

interface ReviveCallArgs {
  dest: `0x${string}`;
  value: bigint;
  weight_limit: { ref_time: bigint; proof_size: bigint };
  storage_deposit_limit: bigint;
  data: Uint8Array;
}

/**
 * The prepared call with its storage deposit limit raised to what the call
 * holds at its peak.
 *
 * `@parity/product-sdk-contracts` (0.11.12) sizes the limit from the dry-run's
 * `storage_deposit`, the net charge once the call has ended. pallet-revive
 * checks the limit against what is held while the call runs, which `setText`
 * exceeds on the way, so the transaction reverts although its dry-run passed
 * (`max_storage_deposit` 629,028,572 against a net 619,200,000 for a first
 * avatar). The dry-run reports that peak; this asks for it. Only the limit
 * moves: what is charged in the end is unchanged. Drop this once the SDK
 * sizes the limit from `max_storage_deposit` itself.
 */
async function withPeakStorageDeposit(
  prepared: unknown,
  runtime: ProfileChain["runtime"],
  origin: string,
): Promise<SubmittableTransaction> {
  const decoded = (prepared as { decodedCall?: { type?: string; value?: { type?: string; value?: ReviveCallArgs } } })
    .decodedCall;
  const args = decoded?.type === "Revive" && decoded.value?.type === "call" ? decoded.value.value : undefined;
  if (args == null) throw new Error("The prepared profile write is not a Revive.call.");
  const dryRun = await runtime.dryRunCall(origin, args.dest, args.value, undefined, undefined, args.data);
  const peak = dryRun.max_storage_deposit.type === "Charge" ? dryRun.max_storage_deposit.value : 0n;
  if (peak <= args.storage_deposit_limit) return prepared as SubmittableTransaction;
  return runtime.api.tx.Revive.call({ ...args, storage_deposit_limit: peak });
}
