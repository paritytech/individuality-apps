// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The home's one block for a person new to the games: what Membership
 *  brings, and Learn more, which opens the Jollity chat. When the host will
 *  not open it, a line says where to find the chat. */
import { useState } from "react";
import { LEARN_MORE, MEMBERSHIP, MEMBERSHIP_LINE, OPEN_THE_CHAT, openJollityChat } from "@features/card/domain/become-member.ts";

export interface BecomeMemberProps {
  /** Opens the chat, resolving whether the host took the link. */
  open?: () => Promise<boolean>;
}

export function BecomeMember({ open = () => openJollityChat() }: BecomeMemberProps) {
  const [refused, setRefused] = useState(false);
  return (
    <section className="card-block become-member" data-testid="become-member">
      <div className="card-label">{MEMBERSHIP}</div>
      <p className="become-member-line">{MEMBERSHIP_LINE}</p>
      <button type="button" className="cta-pill" onClick={() => void open().then((opened) => setRefused(!opened))}>
        {LEARN_MORE}
      </button>
      {refused && <p className="block-note">{OPEN_THE_CHAT}</p>}
    </section>
  );
}
