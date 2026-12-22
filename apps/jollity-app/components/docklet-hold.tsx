// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

"use client"

import { useEffect } from "react"
import { watchDockletHold } from "@/lib/docklet-hold"

export function DockletHold() {
  useEffect(() => watchDockletHold(), [])
  return null
}
