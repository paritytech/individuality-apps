// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useState } from "react";

const MINUTE_MS = 60 * 1000;
const SECOND_MS = 1000;
const HOUR_SECONDS = 60 * 60;

/** Wall-clock seconds, re-read on each minute boundary so countdowns stay
 *  honest. Every tick re-aligns to the next whole minute, so the displayed
 *  minute turns over with the clock instead of drifting behind a fixed
 *  interval — and nothing wakes the page in between.
 *
 *  Pass a target Unix timestamp to get second-boundary ticks instead while
 *  it is positive and at most one hour away, so the countdown shows live
 *  seconds. The cadence is re-decided from the clock on every tick, so the
 *  hook drops back to minute ticks the moment the target passes or is more
 *  than an hour out — no second-level wakeups lingering past the deadline.
 *
 *  A page the host put away has its timers held, so it comes back with the
 *  time it left at: the clock is read again the moment the page is shown,
 *  before a face drawn for that old time (a Start playing for a game since
 *  played) can stay on screen. */
export function useNowSeconds(targetSeconds?: number): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const nowMs = Date.now();
      const remaining =
        targetSeconds == null ? undefined : targetSeconds - Math.floor(nowMs / 1000);
      const secondCadence = remaining != null && remaining > 0 && remaining <= HOUR_SECONDS;
      const delay = secondCadence
        ? SECOND_MS - (nowMs % SECOND_MS)
        : MINUTE_MS - (nowMs % MINUTE_MS);
      timer = window.setTimeout(() => {
        setNow(Math.floor(Date.now() / 1000));
        schedule();
      }, delay);
    };
    const shown = () => {
      if (document.visibilityState === "hidden") return;
      window.clearTimeout(timer);
      setNow(Math.floor(Date.now() / 1000));
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("pageshow", shown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("pageshow", shown);
    };
  }, [targetSeconds]);
  return now;
}
