// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// What Paseo Next V2 holds about one person and one game, for the whole-flow scenarios: her standing, her part in
// the game's draw, and the collectables the game earned her. Reads only, through the SDK's own reads where it has
// one, so that the lab and the apps cannot disagree about a shape. The rules over these facts are in flow-rules.ts.

import { createClient, type PolkadotClient } from 'polkadot-api';
import { getWsProvider } from 'polkadot-api/ws';
import { paseo_asset_hub } from '@parity/product-sdk-descriptors/paseo-asset-hub';
import { paseo_individuality } from '@parity/product-sdk-descriptors/paseo-individuality';
import { gameAirdropEventId, readClaimEligibility, readPersonhoodState } from '@parity/product-sdk-individuality';
import { getClaims } from '@parity/product-sdk-nfts';
import type { Credit, DrawPart, Standing } from './flow-rules.ts';

export const PASEO_PEOPLE_WS = 'wss://paseo-people-next-system-rpc.polkadot.io';
export const PASEO_ASSET_HUB_WS = 'wss://paseo-asset-hub-next-rpc.polkadot.io';

export type PaseoChains = { people: PolkadotClient; assetHub: PolkadotClient; close(): void };

/** Both chains a person's game leaves traces on. `people` may be the lab's own client; then only Asset Hub is opened. */
export function paseoChains(people?: PolkadotClient): PaseoChains {
  const own = people ? undefined : createClient(getWsProvider(PASEO_PEOPLE_WS)), assetHub = createClient(getWsProvider(PASEO_ASSET_HUB_WS));
  return { people: people ?? own!, assetHub, close() { own?.destroy(); assetHub.destroy(); } };
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v && typeof v === 'object' && 'asHex' in v ? (v as { asHex(): string }).asHex() : v));

/** Her standing as the game pallet's score keeps it for her game account. */
export async function readStanding(chains: PaseoChains, account: string): Promise<Standing> {
  const chain = { individuality: chains.people.getTypedApi(paseo_individuality), raw: { individuality: chains.people } };
  const read = await readPersonhoodState(chain as never, { account });
  if (!read.ok) throw Error(`The People chain did not answer for ${account}'s standing: ${String(read.error?.message ?? read.error).slice(0, 300)}`);
  const value = plain(read.value) as { at: { blockNumber: number }; state?: { tag: string }; participant?: Standing['participant'] };
  return { at: value.at.blockNumber, state: value.state?.tag ?? 'unknown', participant: value.participant ?? null };
}

/**
 * Her part in the game's draws: the ticket her sign-up entered, whether the chain lists it as a winner, and what the
 * chain says about a claim. A claim takes the winner's row away, so "not listed" after a win is read together with
 * the claim's own reason.
 */
export async function readDrawPart(chains: PaseoChains, game: number, account: string, airdropIndex = 0): Promise<DrawPart> {
  const api = chains.people.getTypedApi(paseo_individuality);
  const base = await api.constants.Game.airdrop_event_id_base();
  const eventId = gameAirdropEventId({ base, gameIndex: game, airdropIndex });
  const [event, tickets, winners] = await Promise.all([api.query.Airdrop.Events.getValue(eventId as never), api.query.Airdrop.Registrations.getEntries(eventId as never), api.query.Airdrop.Winners.getEntries(eventId as never)]);
  const holder = (value: unknown) => (plain(value) as { value?: { account_id?: string } })?.value?.account_id ?? JSON.stringify(plain(value));
  const mine = tickets.find(entry => holder(entry.value) === account), won = winners.find(entry => holder(entry.keyArgs[1]) === account);
  const chain = { individuality: api, raw: { individuality: chains.people } };
  const claim = await readClaimEligibility(chain as never, { gameIndex: game, airdropIndex, registrant: { tag: 'Account', address: account } as never });
  const eligibility = claim.ok ? plain(claim.value) as Record<string, unknown> : { unread: String(claim.error?.message ?? claim.error).slice(0, 300) };
  return {
    game, airdropIndex, eventId: String(plain(eventId)), drawExists: event !== undefined, phase: (plain(event) as { phase?: { type?: string } } | undefined)?.phase?.type ?? null,
    tickets: tickets.length, winnersListed: winners.length,
    ticket: mine ? String(plain(mine.keyArgs[1])) : null, listedWinner: Boolean(won), claim: eligibility,
  };
}

/** The collectables' credits the game awarded her: one per piece in her book, each with what Asset Hub says of it. */
export async function readCredits(chains: PaseoChains, account: string, game: number): Promise<{ at: { people: number; assetHub: number }; credits: Credit[]; everyGame: Record<string, number> }> {
  const chain = { assetHub: chains.assetHub.getTypedApi(paseo_asset_hub), individuality: chains.people.getTypedApi(paseo_individuality), raw: { assetHub: chains.assetHub, individuality: chains.people } };
  const read = await getClaims(chain as never, { claimant: { tag: 'Account', address: account } });
  if (!read.ok) throw Error(`The chains did not answer for ${account}'s credits: ${String(read.error?.message ?? read.error).slice(0, 300)}`);
  const all = read.value.claims as readonly { hash: string | null; awardBlock: number; awardedAt?: number | null; gameIndex: number | null; state: Credit['state'] }[];
  const everyGame: Record<string, number> = {};
  for (const claim of all) everyGame[String(claim.gameIndex)] = (everyGame[String(claim.gameIndex)] ?? 0) + 1;
  return {
    at: { people: read.value.at.individuality.blockNumber, assetHub: read.value.at.assetHub.blockNumber }, everyGame,
    credits: all.filter(claim => claim.gameIndex === game).map(claim => ({ hash: claim.hash, awardBlock: claim.awardBlock, awardedAt: claim.awardedAt ? new Date(claim.awardedAt * 1000).toISOString() : null, state: claim.state })),
  };
}
