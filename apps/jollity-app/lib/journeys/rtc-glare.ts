// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * THE IGNORED STATEMENT GLARE AS TELEMETRY (lib/webrtc/glare-ignored.ts has
 * the episodes): per finished episode, one `rtc.statement_glare_ignored`
 * counter point (the number 1, so `sum()` by `rtc.glare_exit` adds up) and
 * one `rtc.statement_glare_ignored_ms` distribution point, the time from the
 * first ignore to the end of the wait, with the same attributes. Both carry
 * the exit as the text `rtc.glare_exit` (answer_received, connect_by,
 * answer_timeout, rebuild, peer_left, mesh_closed). The counter is what to
 * aggregate; the exit is never a number. A diagnostic: it changes nothing in
 * the game.
 */
import { recordCount, recordDistribution } from "../telemetry"
import type { GlareIgnoredEvent } from "../webrtc/glare-ignored"

export function glareAttrs(event: GlareIgnoredEvent): Record<string, string> {
  return { "rtc.glare_exit": event.exit }
}

/** `attrs` are the link's: pair, peer index, round */
export function recordGlareIgnored(event: GlareIgnoredEvent, attrs: Record<string, string>): void {
  const all = { ...glareAttrs(event), ...attrs }
  recordCount("rtc.statement_glare_ignored", 1, all)
  recordDistribution("rtc.statement_glare_ignored_ms", event.ms, "millisecond", all)
}
