// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card's state: where the player stands, as `@individuality/standing`
 * defines it for Humanity and Jollity alike (`playerStanding`), with the two
 * things only this product's card needs on top.
 *
 * The stage, the seat and the at-risk flag are the package's, and nothing
 * here decides them: its header holds the machine (every stage, seat and
 * transition), and this file is not a second copy of it. What Humanity adds:
 *
 * - **Devicehood.** The package's stage `new` is everyone with no score row.
 *   The card splits it by the lite ring: a person the Polkadot app has set up
 *   (`devicehood`) or one it has not (`resolveDevicehood`).
 * - **The streak** (`activeWeeks`, `lastAttendedGame`) on the stages that hold
 *   Membership, for the home's attendance row.
 *
 * The rings stay the source of truth for Membership: the package reads the
 * Membership ring's answer for the person's own key (`chain.ring`), which
 * Humanity asks with the key the host derives (`ringStandingOf` in
 * humanity-card-data.ts), and a ring answer is never overruled by a score.
 * DotNS is not consulted.
 *
 * `deriveHumanityCardState` takes the player's choice on the weekly games,
 * which moves the seat between playing and sitting out and nothing else. A
 * card read holds no choice, so the state it carries is derived with the
 * choice unread; the home, which reads the choice, derives it again with it.
 */
import { playerStanding, type ChainStanding, type PlayerStanding, type StandingRules } from "@individuality/standing";
import type { Participation } from "@individuality/shared-records";

import type { RingPosition } from "@humanity/shared/chain/ring-membership.ts";

/** Everything the card derives a state from, resolved per account at one block. */
export interface HumanityCardSnapshot {
  /** Presence of a `PeopleLite.LitePeople` record. The last-resort evidence
   *  of Devicehood: used only when the lite ring cannot be asked at all. */
  isLitePerson: boolean;
  /** A DotNS label with no lite `.<digits>` suffix. Display and the
   *  username-claim flow only: the state derivation does not read it, since
   *  a naming convention is not evidence of personhood. */
  isUpgradedIdentity: boolean;
  /**
   * What the chain holds for the person, in the package's terms: the score
   * row (under the game account, or the person's alias), the game seat, the
   * Membership ring's answer for their key, and the block it was read at.
   */
  chain: ChainStanding;
  /** The tier in force at that block, the pallet constants and the block time. */
  rules: StandingRules;
  /**
   * Where this person's key stands with the **lite (Devicehood) ring**.
   * `null` is "unanswerable": no lite key from the host and no
   * `PeopleLite.LitePeople` record to take one from, in which case
   * {@link isLitePerson} is all that is left.
   */
  devicehoodRing: RingPosition | null;
  /**
   * True when the score row sits under the person's alias (`Person(alias)`)
   * and not under the game account. `Score.register` reads the row under its
   * signer, so the game account cannot restore such a row: the state then
   * carries no restore verdict, and no surface says one is on its way.
   */
  aliasRow?: boolean;
}

type Standing<S extends PlayerStanding["stage"]> = Extract<PlayerStanding, { stage: S }>;

/** The streak a card that holds Membership shows: consecutive attended games, 0 when the last one was missed. */
interface Streak {
  activeWeeks: number;
  lastAttendedGame: number | null;
}

/** The closed set of states a Humanity card can be in: the package's standing, stage for stage. */
export type HumanityCardState =
  /**
   * No score row. `devicehood` is the card's own split: true for a person
   * the lite ring holds (the person's card), false for one it does not (not
   * set up yet). It carries the threshold so the face can draw the empty
   * stripe a candidate will fill.
   */
  | { stage: "new"; devicehood: boolean; personhoodThreshold: number }
  | Standing<"candidate">
  /** `recent` as a member carries it: the wait on the ring shows the same recent games. */
  | (Standing<"finishing"> & Streak & Pick<Standing<"member">, "recent">)
  | (Standing<"member"> & Streak)
  | Standing<"suspended">
  | Standing<"removed">;

export type HumanityCardStage = HumanityCardState["stage"];

/**
 * Every stage a {@link HumanityCardState} can carry, for data that crosses a
 * boundary untyped: a snapshot or a cache written by another build can name a
 * state this one has no face for. The `Record` keeps the list in step with
 * the union.
 */
const STAGES: Record<HumanityCardStage, true> = {
  new: true,
  candidate: true,
  finishing: true,
  member: true,
  suspended: true,
  removed: true,
};

/** Whether `value` is a card state this build can draw. Checks the stage, and the split a `new` card carries. */
export function isHumanityCardState(value: unknown): value is HumanityCardState {
  if (typeof value !== "object" || value === null) return false;
  const { stage, devicehood } = value as { stage?: unknown; devicehood?: unknown };
  if (typeof stage !== "string" || !Object.hasOwn(STAGES, stage)) return false;
  return stage !== "new" || typeof devicehood === "boolean";
}

/** The choice of a card read, which holds none: the seat reads as the chain alone has it. */
export const CHOICE_UNREAD: Participation = { state: "unknown" };

/**
 * What the **lite ring** says, asked only of people with no score row and no
 * Membership.
 *
 * Any position at all is Devicehood: a queued or suspended lite key still
 * belongs to someone who proved a device or paid the fee. `absent` is the
 * chain saying they are not there. `null` is the lite ring never asked, and
 * then the presence of the `PeopleLite.LitePeople` record is the only
 * evidence left.
 */
function resolveDevicehood(position: RingPosition | null, isLitePerson: boolean): boolean {
  return position == null ? isLitePerson : position.kind !== "absent";
}

/**
 * The card state of `snapshot` under `choice`, at `nowMs` (which only turns a
 * seat that is out into one that can be removed; the block's own time by
 * default).
 */
export function deriveHumanityCardState(
  snapshot: HumanityCardSnapshot,
  choice: Participation = CHOICE_UNREAD,
  nowMs: number = snapshot.chain.at.timestampMs,
): HumanityCardState {
  const standing = playerStanding(snapshot.chain, snapshot.rules, choice, nowMs);
  const participant = snapshot.chain.row?.participant ?? null;
  switch (standing.stage) {
    case "unknown":
      // `playerStanding` says unknown only for a chain that was not read, and a snapshot is one that was
      throw new Error("a card snapshot holds no chain read");
    case "new":
      return {
        stage: "new",
        devicehood: resolveDevicehood(snapshot.devicehoodRing, snapshot.isLitePerson),
        personhoodThreshold: snapshot.rules.personhoodThreshold,
      };
    case "finishing":
    case "member": {
      const streak = {
        activeWeeks: participant !== null && participant.streak.tag === "Attended" ? participant.streak.count : 0,
        lastAttendedGame: participant?.lastAttendedGame ?? null,
      };
      if (standing.stage === "member") return { ...standing, ...streak };
      const window = snapshot.rules.absence?.window;
      const recent = participant === null || window === undefined ? null : { history: participant.attendanceHistory, window };
      return { ...standing, ...streak, recent };
    }
    case "suspended":
      return snapshot.aliasRow === true ? { ...standing, restore: null } : standing;
    case "candidate":
    case "removed":
      return standing;
  }
}

/**
 * The state as one word, for a log line, a telemetry tag or a DOM hook: the
 * stage, with the card's own split of `new` (`devicehood`, `not-enrolled`).
 */
export function cardStateTag(state: HumanityCardState): string {
  return state.stage === "new" ? (state.devicehood ? "devicehood" : "not-enrolled") : state.stage;
}
