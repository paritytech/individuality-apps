// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The app's card: the CSS card where there is no WebGL2 (jsdom has none),
 *  the words a screen reader needs, and the hooks end-to-end readers check
 *  it by (docs/test-ids.md). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MemberCard } from "@features/card/components/MemberCard.tsx";
import { cardFaceOf, cardLookOf } from "@features/card/domain/card-look.ts";
import { cardStateTag, type HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";

import { SKIPPING, state } from "../../../support/card-states.ts";

const ADDRESS = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5";
const OWNER = "5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y";

const candidate = (score: number, personhoodThreshold: number): HumanityCardState => state.candidate(score, personhoodThreshold);
/** A member with this tenure, on a streak of `activeWeeks`. */
const member = (tenureGames: number | null, activeWeeks = 5): HumanityCardState =>
  state.member({ tenureGames, row: { streak: { tag: "Attended", count: activeWeeks } } });

/** One card per look a standing has, by the word a reader would call it. */
const STATES = {
  "not-enrolled": state.notEnrolled(),
  devicehood: state.devicehood(),
  candidate: candidate(4, 6),
  finishing: state.finishingRing(),
  member: member(26),
  "at-risk": state.atRisk({ tenureGames: 52 }),
  out: state.memberOut(),
  removable: state.memberRemovable(),
  suspended: state.suspended({ tenureGames: 2 }),
  restoring: state.restoring(),
  removed: state.removed(),
} satisfies Record<string, HumanityCardState>;
const NAMED = Object.entries(STATES) as [keyof typeof STATES, HumanityCardState][];
/** The cards that carry an overlay: the tab, or the cut. */
const OVERLAID: ReadonlySet<string> = new Set(["at-risk", "removable", "suspended", "restoring", "removed"]);

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.getByTestId("membership-card");

describe("MemberCard without WebGL", () => {
  it.each(NAMED)(
    "draws %s as the CSS card, its name and status there for screen readers",
    (_, state) => {
      render(createElement(MemberCard, { state, accountAddress: ADDRESS, displayName: "erinb" }));
      expect(card().dataset["render"]).toBe("css");
      expect(card().querySelector("canvas")).toBeNull();
      expect(screen.getByTestId("card-username").textContent).toBe("erinb");
      expect(screen.getByTestId("card-username").closest("[aria-hidden]")).toBeNull();
      expect(screen.getByTestId("card-label").closest("[aria-hidden]")).toBeNull();
    },
  );

  it("reads a member's rank, from tenure, in the card's words", () => {
    render(createElement(MemberCard, { state: member(26, 1), accountAddress: ADDRESS }));
    expect(screen.getByTestId("card-label").textContent).toBe("Strong Member");
    expect(card().dataset["rank"]).toBe("strong");
    expect(card().querySelector(".idcard-status")?.textContent).toBe("Strong Member");
  });

  it("claims no rank where the tenure is not known", () => {
    render(createElement(MemberCard, { state: member(null, 1), accountAddress: ADDRESS }));
    expect(screen.getByTestId("card-label").textContent).toBe("Member");
    expect(card().dataset["rank"]).toBeUndefined();
    expect(card().querySelector(".idcard-status")?.textContent).toBe("Member");
  });

  it("wears the look's colours from the designs", () => {
    render(createElement(MemberCard, { state: member(52), accountAddress: ADDRESS }));
    const vars = cardFaceOf(cardLookOf(member(52))).vars;
    expect(card().style.getPropertyValue("--c-bg")).toBe(vars["--c-bg"]);
    expect(card().style.getPropertyValue("--c-ink")).toBe(vars["--c-ink"]);
    expect(card().querySelector(".idcard-wordmark.is-raised")).not.toBeNull();
  });

  it("labels a candidate's progress line with the chain's figures", () => {
    render(createElement(MemberCard, { state: candidate(4, 6), accountAddress: ADDRESS }));
    const line = screen.getByRole("img", { name: "Progress to membership: 4 of 6" });
    expect(line.style.getPropertyValue("--progress")).toBe(String(4 / 6));
    expect(card().querySelector(".idcard-wordmark.is-printed")).not.toBeNull();
  });

  it("keeps the QR glyph a button that turns the card over", () => {
    // Reduced motion turns the card at once rather than tweening it.
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    render(createElement(MemberCard, { state: member(1), accountAddress: ADDRESS, interactive: true, qrPayload: OWNER }));
    expect(card().classList.contains("is-flipped")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Flip the card" }));
    expect(card().classList.contains("is-flipped")).toBe(true);
  });

  it.each(["at-risk", "removable"] as const)("sticks the tab on a member's card that is %s", (name) => {
    render(createElement(MemberCard, { state: STATES[name], accountAddress: ADDRESS }));
    expect(card().classList.contains("has-tab")).toBe(true);
    expect(screen.getByTestId("card-badge").className).toBe("idcard-tab");
  });

  it.each(["suspended", "restoring", "removed"] as const)("punches the cut through a card that is %s", (name) => {
    render(createElement(MemberCard, { state: STATES[name], accountAddress: ADDRESS }));
    expect(card().classList.contains("has-cut")).toBe(true);
    expect(screen.getByTestId("card-badge").className).toBe("idcard-punch");
    expect(card().style.getPropertyValue("--punch-mask")).toContain("radial-gradient");
  });

  // The status words of .claude/plans/standing/words-draft.md, under the rank the card keeps.
  it.each([
    ["at-risk", "Veteran Member \u00B7 At risk", "Veteran Member, at risk"],
    ["out", "Returning Member \u00B7 Not playing", "Returning Member, not playing"],
    ["removable", "Returning Member \u00B7 Can be removed", "Returning Member, can be removed"],
    ["restoring", "Returning Member \u00B7 Restoring\u2026", "Returning Member, restoring"],
    ["suspended", "Returning Member \u00B7 Suspended", "Returning Member, suspended"],
    ["removed", "Membership ended", "Membership ended"],
    ["candidate", "Candidate", "Candidate"],
  ] as const)("says where a card that is %s stands, on its face and to a screen reader", (name, status, label) => {
    render(createElement(MemberCard, { state: STATES[name], accountAddress: ADDRESS }));
    expect(card().querySelector(".idcard-status")?.textContent).toBe(status);
    expect(screen.getByTestId("card-label").textContent).toBe(label);
  });

  it("says nothing on the face of a member who is out of the games but the words: no overlay", () => {
    render(createElement(MemberCard, { state: STATES.out, accountAddress: ADDRESS }));
    expect(card().classList.contains("has-tab")).toBe(false);
    expect(card().classList.contains("has-cut")).toBe(false);
    expect(screen.queryByTestId("card-badge")).toBeNull();
  });
});

describe("MemberCard markup", () => {
  const markup = (state: HumanityCardState, extra: Partial<Parameters<typeof MemberCard>[0]> = {}) =>
    renderToStaticMarkup(createElement(MemberCard, { state, accountAddress: ADDRESS, ...extra }));
  const attr = (html: string, name: string) => html.match(new RegExp(`${name}="([^"]*)"`))?.[1];
  const nameIn = (html: string) => html.match(/data-testid="card-username"[^>]*>([^<]*)</)?.[1];

  it("names the card, its username and its status label in every state", () => {
    for (const [name, state] of NAMED) {
      const html = markup(state);
      expect(html, name).toContain('data-testid="membership-card"');
      expect(attr(html, "data-card-state"), name).toBe(cardStateTag(state));
      expect(html, name).toContain('data-testid="card-username"');
      expect(html, name).toContain('class="sr-only" data-testid="card-label"');
      expect(attr(html, "data-render"), name).toBe("css");
    }
  });

  it("names the state by its stage, a new person by the card's own split, and the seat beside it", () => {
    const hooks = (state: HumanityCardState) => {
      const html = markup(state);
      return [attr(html, "data-card-state"), attr(html, "data-seat")];
    };
    expect(hooks(STATES["not-enrolled"])).toEqual(["not-enrolled", undefined]);
    expect(hooks(STATES.devicehood)).toEqual(["devicehood", undefined]);
    expect(hooks(STATES.candidate)).toEqual(["candidate", "playing"]);
    expect(hooks(STATES.finishing)).toEqual(["finishing", "playing"]);
    expect(hooks(STATES.member)).toEqual(["member", "playing"]);
    expect(hooks(STATES["at-risk"])).toEqual(["member", "playing"]);
    expect(hooks(state.atRisk({}, SKIPPING))).toEqual(["member", "sitting-out"]);
    expect(hooks(STATES.out)).toEqual(["member", "out"]);
    expect(hooks(STATES.removable)).toEqual(["member", "removable"]);
    expect(hooks(STATES.suspended)).toEqual(["suspended", "playing"]);
    expect(hooks(STATES.removed)).toEqual(["removed", undefined]);
  });

  it("shows the host's username, or else the shortened owner address", () => {
    expect(nameIn(markup(member(1), { displayName: "erinb" }))).toBe("erinb");
    expect(nameIn(markup(member(1), { displayName: "marlow.42" }))).toBe("marlow.42");
    expect(nameIn(markup(member(1)))).toBe("15oF4u…6Sp5");
    expect(nameIn(markup(member(1), { displayName: "   " }))).toBe("15oF4u…6Sp5");
  });

  it("carries score, the at-risk mark and streak only in the states that have them", () => {
    const figures = (state: HumanityCardState) => {
      const html = markup(state);
      return { score: attr(html, "data-score"), atRisk: html.includes("data-at-risk"), streak: attr(html, "data-streak") };
    };
    const none = { score: undefined, atRisk: false, streak: undefined };
    expect(figures(STATES["not-enrolled"])).toEqual(none);
    expect(figures(STATES.devicehood)).toEqual(none);
    expect(figures(STATES.suspended)).toEqual(none);
    expect(figures(STATES.removed)).toEqual(none);
    expect(figures(STATES.candidate)).toEqual({ ...none, score: "4" });
    expect(figures(STATES.finishing)).toEqual({ ...none, streak: "3" });
    expect(figures(STATES.member)).toEqual({ ...none, streak: "5" });
    expect(figures(STATES["at-risk"])).toEqual({ ...none, atRisk: true, streak: "1" });
    expect(markup(STATES.member)).not.toContain("data-misses");
  });

  it("carries the finalized owner as data-account, and nothing without one", () => {
    expect(attr(markup(STATES.member, { ownerAccount: OWNER }), "data-account")).toBe(OWNER);
    for (const ownerAccount of [undefined, null, ""]) {
      const html = markup(STATES.member, { ownerAccount });
      expect(html).not.toContain("data-account");
      expect(html).not.toContain(ADDRESS);
    }
  });

  it("marks the badge only on a card with an overlay", () => {
    for (const [name, state] of NAMED) {
      expect(markup(state).includes('data-testid="card-badge"'), name).toBe(OVERLAID.has(name));
    }
  });

  it("draws the progress line on a candidate's card only", () => {
    expect(markup(STATES.candidate)).toContain('data-hint="stripe"');
    expect(markup(STATES.devicehood)).not.toContain('data-hint="stripe"');
    expect(markup(STATES.member)).not.toContain('data-hint="stripe"');
  });

  it("marks the back's code only on an interactive card with a payload", () => {
    expect(markup(STATES.member, { interactive: true, qrPayload: "humanity:code" })).toContain(
      'class="idcard-qr-relief" data-testid="card-qr"',
    );
    expect(markup(STATES.member, { interactive: true, qrPayload: null })).not.toContain('data-testid="card-qr"');
    expect(markup(STATES.member, { qrPayload: "humanity:code" })).not.toContain('data-testid="card-qr"');
  });
});
