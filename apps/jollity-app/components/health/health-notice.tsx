// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

"use client"

/**
 * The player sees that something is wrong, without hunting for it: this says
 * what broke, as soon as it is sure, and keeps them in the game while they
 * read it.
 *
 * The blame is debounced both ways (`useDebouncedBlame`), so a round
 * transition does not flash the notice.
 *
 * A rung marked `knownBlocker` never raises this on its own (see
 * `classifyLadder`): a TURN credential failure alone still leaves STUN, which
 * connects most pairs, and a warning over a game that plays fine would train
 * exactly that blindness.
 */
import { useState } from "react"
import type { LadderVerdict } from "@jollity/statement-core"
import { Button } from "@/components/ui/button"
import { HealthDetails } from "./health-details"
import { noticeHeadline } from "@/lib/health/copy"
import type { HealthNoticeVariant } from "@/lib/health/notice"
import { useDebouncedBlame } from "@/lib/health/use-debounced-blame"

export function HealthNotice({
  verdict,
  variant = "connection",
  hostAnswering = false,
  noUsablePath = false,
}: {
  verdict: LadderVerdict | null
  variant?: HealthNoticeVariant
  hostAnswering?: boolean
  noUsablePath?: boolean
}) {
  const blame = useDebouncedBlame(verdict, hostAnswering, noUsablePath)
  const [open, setOpen] = useState(false)

  if (variant === "host-reconnecting")
    return (
      <div
        role="status"
        data-testid="host-stuck-bar"
        data-restart-advice="reconnecting"
        className="fixed inset-x-0 top-0 z-[810] bg-secondary px-4 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 text-center text-sm font-medium text-secondary-foreground"
      >
        Reconnecting…
      </div>
    )

  if (variant === "host-stuck")
    return (
      <div
        role="alert"
        data-testid="host-stuck-bar"
        className="fixed inset-x-0 top-0 z-[810] bg-destructive px-4 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 text-center text-sm font-medium text-destructive-foreground"
      >
        Your Polkadot app is stuck, restart it
      </div>
    )

  if (!blame) return null

  if (open) {
    return (
      <div
        role="dialog"
        aria-label="Connection details"
        className="fixed inset-0 z-[900] flex flex-col items-center docklet-clear-6 overflow-y-auto overscroll-contain bg-background/97 px-6 pt-[env(safe-area-inset-top)] backdrop-blur-sm"
      >
        <HealthDetails verdict={verdict} />
        {/* the button has a 150 ms transition of its own, so the wrapper carries the 300 ms of the bars */}
        <div className="sticky bottom-[var(--docklet-inset)] flex [transition:bottom_300ms_ease-out] motion-reduce:transition-none">
          <Button variant="tertiary" onClick={() => setOpen(false)}>
            Back to the game
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-[800] flex items-center gap-3 bg-destructive px-4 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 text-sm font-medium text-destructive-foreground"
    >
      <span className="flex-1 text-left">{noticeHeadline(blame.layer)}</span>
      <Button size="xs" variant="secondary" className="flex-none" onClick={() => setOpen(true)}>
        What&apos;s wrong?
      </Button>
    </div>
  )
}
