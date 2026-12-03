// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The dotNS name whose profile record the avatar tracker follows.
 *
 * A person has a lite name such as `alice.01`, and after the upgrade also a
 * full name such as `alice`. Each name has its own profile record. The tracker
 * follows the record under the person's primary username, which the host
 * reports as the full name once the person has one and as the lite name
 * before that. It does not read the record under the other name.
 */
import type { HumanityUserId } from "@humanity/shared/identity/humanity-user-id.ts";

/** One dotNS label: letters, digits and inner hyphens. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * The name of `identity`, without the network suffix. Null when there is no
 * identity, or its name is not one that dotNS can contain: a lite name, or a
 * full name of one label.
 */
export function profileNameOf(identity: HumanityUserId | null): string | null {
  if (identity == null) return null;
  return !identity.isUpgraded || DNS_LABEL.test(identity.username) ? identity.username : null;
}
