// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

const INSET = "--docklet-inset"
const CONTROL = "button, a, input, select, textarea, label, [role=slider]"
/** iOS was seen to send the click 80 to 110 ms after the finger lifts. The rest is margin */
export const NO_CLICK_MS = 400

/**
 * Keeps the bottom bars where they are while a control is pressed.
 *
 * The host tucks its docklet on the first touch outside it, and a click is
 * hit-tested after the bars have come down, so without this the tap lands on
 * the page behind the button.
 */
export function watchDockletHold(): () => void {
  const root = document.documentElement
  let noClick: ReturnType<typeof setTimeout> | undefined
  const hold = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest(CONTROL)) return
    clearTimeout(noClick)
    root.style.setProperty(INSET, getComputedStyle(root).getPropertyValue(INSET))
  }
  const letGo = () => {
    clearTimeout(noClick)
    root.style.removeProperty(INSET)
  }
  const letGoWithoutClick = () => {
    clearTimeout(noClick)
    noClick = setTimeout(letGo, NO_CLICK_MS)
  }
  addEventListener("pointerdown", hold, true)
  addEventListener("pointerup", letGoWithoutClick, true)
  addEventListener("pointercancel", letGo, true)
  addEventListener("click", letGo, true)
  return () => {
    removeEventListener("pointerdown", hold, true)
    removeEventListener("pointerup", letGoWithoutClick, true)
    removeEventListener("pointercancel", letGo, true)
    removeEventListener("click", letGo, true)
    letGo()
  }
}
