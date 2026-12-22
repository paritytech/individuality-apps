// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The promotion over the live home: "Choose your name" goes to the name
 *  screen, and "Not now" puts the moment away without putting the name
 *  away: the member home offers the claim, and the launch may open it. */
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render as renderBare, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), dismissAction: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("@shared/navigation/humanity-action-session.tsx", () => ({
  useHumanityActionSession: () => ({ dismiss: mocks.dismissAction, dismissed: [], refreshing: false }),
}));
vi.mock("@features/card/hooks/use-register-for-game.ts", () => ({
  useRegisterForGame: () => ({ register: () => undefined, registering: false, registeringLabel: null, error: null }),
}));
vi.mock("qrcode", () => ({ toDataURL: () => Promise.resolve("data:image/png;base64,QR") }));

import { PrizeLiveHomeBlock } from "@features/prize/components/PrizeLiveHomeBlock.tsx";
import { usernameClaimTarget } from "@humanity/shared/card/username-claim.ts";
import { cardOf, read, state, TAKING_PART } from "../../../support/card-states.ts";

const ACCOUNT = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const member = state.member({ row: { streak: { tag: "Attended", count: 1 } } });
const cardResult = cardOf(read.member({ row: { streak: { tag: "Attended", count: 1 } } }), {
  primaryUsername: "marlow.42",
  accountAddress: ACCOUNT,
  ownerAccount: ACCOUNT,
  playerIdentities: { accountAddress: "5Game" },
});
/** The player's choice, as the weekly session hands it to the block. */
const participation = { standing: TAKING_PART, act: async () => true, acting: false, error: null };
const signUp = { register: () => undefined, registering: false, registeringLabel: null, error: null } as never;

/** The block reads the seat path through a query, so it renders under a client. */
function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderBare(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  mocks.navigate.mockClear();
  mocks.dismissAction.mockClear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  const dismiss = vi.fn();
  render(
    <PrizeLiveHomeBlock
      cardResult={cardResult}
      participation={participation}
      signUp={signUp}
      game={null}
      gamePending={false}
      gameUnavailable={false}
      dailyPrizeAvailable={false}
      openDaily={() => undefined}
      membershipNote={null}
      promotion={{
        promotion: {
          from: state.candidate(9),
          to: member,
        },
        dismiss,
      }}
    />,
  );
  return dismiss;
}

describe("PrizeLiveHomeBlock promotion", () => {
  it("offers a fresh member with a numbered lite name the claim", () => {
    expect(usernameClaimTarget(cardResult)).toMatchObject({
      kind: "available",
      currentLiteUsername: "marlow.42",
    });
  });

  it("leaves the name on offer once the moment is put away", async () => {
    function Page() {
      const [latched, setLatched] = useState(true);
      return (
        <PrizeLiveHomeBlock
          cardResult={cardResult}
      participation={participation}
      signUp={signUp}
          game={null}
          gamePending={false}
          gameUnavailable={false}
          dailyPrizeAvailable={false}
          openDaily={() => undefined}
          membershipNote={null}
          promotion={{
            promotion: latched
              ? { from: state.finishingRing(), to: member }
              : null,
            dismiss: () => setLatched(false),
          }}
        />
      );
    }
    render(<Page />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    });
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    // Not dismissed for the visit: the launch action may still open the claim.
    expect(mocks.dismissAction).not.toHaveBeenCalled();
    expect(screen.getByText("Claim your member username")).toBeTruthy();
  });

  it("goes to the name screen from the moment", async () => {
    const dismiss = mount();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Choose your name" }));
    });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/claim-username" });
  });
});
