// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Where the player stands with the weekly games is kept in two records
 * (`@individuality/shared-records`, participation.ts): Jollity's, which its
 * chat worker writes when the player takes part from Jollity and this product
 * only reads, and this product's own, which only this product writes: the
 * player's opt-out, their skip of one game, and their way back in.
 *
 * A read the host refused (Jollity's manifest grants no storage) is no
 * record. A read that failed, timed out or found a record this build cannot
 * parse is unknown (`undefined`), and this product never writes over its own
 * record while it is unknown.
 */
import {
  HUMANITY_PARTICIPATION_KEY,
  JOLLITY_PARTICIPATION_KEY,
  humanityAct,
  parseHumanityParticipation,
  parseJollityParticipation,
  type HumanityParticipation,
  type JollityParticipation,
  type ParticipationAct,
} from "@individuality/shared-records";

import { getHostLocalStorage } from "@humanity/shared/chain/host-api.ts";
import { loggerFor } from "@humanity/shared/logging/logger.ts";
import { withTimeout } from "@humanity/shared/utils/with-timeout.ts";
import { jollityStorage, ReadRefused } from "./game-registration-read.ts";

const logger = loggerFor("card", "participation");

/** A local storage call answers in milliseconds; anything slower is a stuck host. */
const STORAGE_TIMEOUT_MS = 5_000;

export interface ParticipationRecords {
  /** Jollity's record: null for none, undefined when unknown. */
  jollity: JollityParticipation | null | undefined;
  /** This product's record: null for none, undefined when unknown. */
  humanity: HumanityParticipation | null | undefined;
}

async function readJollity(): Promise<JollityParticipation | null | undefined> {
  try {
    const store = await jollityStorage();
    if (store == null) return null;
    const stored = await withTimeout(store.readJSON(JOLLITY_PARTICIPATION_KEY), STORAGE_TIMEOUT_MS, "Timed out reading Jollity's participation record.");
    return parseJollityParticipation(stored);
  } catch (error) {
    if (error instanceof ReadRefused) return null;
    logger.warning("Jollity's participation record could not be read: {detail}", { detail: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

async function readOwn(): Promise<HumanityParticipation | null | undefined> {
  try {
    const store = await getHostLocalStorage();
    if (store == null) return null;
    const stored = await withTimeout(store.readJSON(HUMANITY_PARTICIPATION_KEY), STORAGE_TIMEOUT_MS, "Timed out reading the participation record.");
    return parseHumanityParticipation(stored);
  } catch (error) {
    logger.warning("the participation record could not be read: {detail}", { detail: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

/** Both records. Never throws: what could not be read is unknown. */
export async function readParticipationRecords(): Promise<ParticipationRecords> {
  const [jollity, humanity] = await Promise.all([readJollity(), readOwn()]);
  return { jollity, humanity };
}

/**
 * Records the player's opt-out, their skip of one game, or their way back in, stamped
 * after the newest act either record holds, so it wins over them. Refuses
 * while either record is unknown, and rejects when storage did not take it,
 * so the home never shows a choice that was not saved.
 */
export async function writeParticipationAct(act: ParticipationAct, records: ParticipationRecords): Promise<HumanityParticipation> {
  const { jollity, humanity } = records;
  if (jollity === undefined || humanity === undefined) throw new Error("The participation records are not read yet.");
  const store = await getHostLocalStorage();
  if (store == null) throw new Error("No host storage to keep the choice in.");
  const next = humanityAct(act, Date.now(), jollity, humanity);
  await withTimeout(store.writeJSON(HUMANITY_PARTICIPATION_KEY, next), STORAGE_TIMEOUT_MS, "Timed out saving the participation record.");
  return next;
}
