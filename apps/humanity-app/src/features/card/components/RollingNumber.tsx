// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** A number whose changed characters roll, and whose others stay put: the
 *  count of players on the weekly game block. The first value is simply
 *  there. The number is read out once, as plain text; the moving characters
 *  are hidden from assistive technology. With reduced motion they only fade
 *  (home.css).
 *
 *  The idea, characters drawn one by one and only the changed ones moved, is
 *  that of the MIT `torph` package; nothing of its code is used. */
import { useState } from "react";

import { rollSlots } from "@features/card/domain/rolling-number.ts";

export function RollingNumber({ value, className }: { value: string; className?: string }) {
  // The value before this one, and a count of changes, which keys the moving
  // characters so each change starts their animation afresh.
  const [roll, setRoll] = useState<{ value: string; previous: string | null; change: number }>(() => ({
    value,
    previous: null,
    change: 0,
  }));
  if (roll.value !== value) setRoll({ value, previous: roll.value, change: roll.change + 1 });
  const slots = rollSlots(roll.previous, roll.value);

  return (
    <span className={className == null ? "roll" : `roll ${className}`}>
      <span className="sr-only">{roll.value}</span>
      <span className="roll-glyphs" aria-hidden="true">
        {slots.map((slot) => (
          <span className="roll-slot" key={slot.key}>
            {slot.rolls && slot.leaving != null && (
              <span className="roll-ch is-leave" key={`l${roll.change}`}>
                {slot.leaving}
              </span>
            )}
            <span className={slot.rolls ? "roll-ch is-enter" : "roll-ch"} key={slot.rolls ? `e${roll.change}` : "s"}>
              {slot.char}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}
