// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a `Game.Players` row holds the player as signed up for the current game.
 *
 * Runtime 3_007_000 holds `registration: NotRegistered | Registered | Unregistered` (it replaced `registered: bool`).
 * The lab reads storage untyped, so the shape check is ours: `Unregistered` (opted out of this game) is not signed up,
 * no row is not signed up, and any other shape, the old `registered: bool` row included, throws.
 */
export function signedUp(row: unknown): boolean {
  if (row === undefined || row === null) return false;
  if (typeof row !== 'object') throw Error(`Game.Players: not a player row (${typeof row})`);
  if (!('registration' in row)) throw Error('Game.Players: a row without registration');
  const registration = (row as { registration: unknown }).registration;
  const type = typeof registration === 'object' && registration !== null ? (registration as { type?: unknown }).type : undefined;
  if (type === 'Registered') return true;
  if (type === 'NotRegistered' || type === 'Unregistered') return false;
  throw Error(`Game.Players: unknown registration ${JSON.stringify(type)}`);
}
