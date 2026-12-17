// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Whether a `Game.Players` row holds the player as signed up for the current game, in either runtime's shape.
 *
 * Runtime 3_007_000 replaced `registered: bool` with `registration: NotRegistered | Registered | Unregistered`
 * (Previewnet runs it, paseo-next-v2 follows). The lab reads storage untyped, so a read of the new shape does not throw:
 * a bare `row.registered` check would quietly read every player as not signed up. `Unregistered` (opted out of this
 * game) is not signed up. No row is not signed up; a row with neither field is a shape no runtime has, and throws.
 */
export function signedUp(row: unknown): boolean {
  if (row === undefined || row === null) return false;
  if (typeof row !== 'object') throw Error(`Game.Players: not a player row (${typeof row})`);
  if ('registered' in row) return (row as { registered: unknown }).registered === true;
  if ('registration' in row) {
    const registration = (row as { registration: unknown }).registration;
    const type = typeof registration === 'object' && registration !== null ? (registration as { type?: unknown }).type : undefined;
    if (type === 'Registered') return true;
    if (type === 'NotRegistered' || type === 'Unregistered') return false;
    throw Error(`Game.Players: unknown registration ${JSON.stringify(type)}`);
  }
  throw Error('Game.Players: a row with neither registered nor registration');
}
