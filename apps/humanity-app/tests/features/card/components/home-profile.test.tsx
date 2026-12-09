// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The photo and name on the home: a setup block until something is saved,
 *  a quiet line after, only for the silver card; and the code button, which
 *  puts the code in place of the blocks until Close. */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MemberHomeScreen } from "@features/card/components/MemberHomeScreen.tsx";
import { useHomeProfile } from "@features/card/components/ProfileEditor.tsx";
import { resetProfileStoreForTests } from "@features/card/storage/profile-store.ts";
import type { HumanityCardState } from "@humanity/shared/card/humanity-card-state.ts";
import { useDebugStore } from "@features/debug/debug-store.ts";

vi.mock("@features/card/hooks/use-register-for-game.ts", () => ({
  useRegisterForGame: () => ({ register: () => undefined, registering: false, registeringLabel: null, error: null }),
}));
const chain = vi.hoisted(() => ({
  readAvatar: vi.fn(),
  publishAvatar: vi.fn(),
  writePocketProfile: vi.fn(),
}));
vi.mock("@humanity/shared/pocket/pocket-profile.ts", () => ({ writePocketProfile: chain.writePocketProfile }));
vi.mock("@features/card/chain/profile/read.ts", () => ({ readAvatar: chain.readAvatar }));
vi.mock("@features/card/chain/profile/publish.ts", () => ({
  publishAvatar: chain.publishAvatar,
  PUBLISH_STEP_LABELS: { read: "Reading your profile" },
}));
vi.mock("@features/card/chain/profile/owner.ts", () => ({
  profileLabel: (username: string) => username,
  resolveProfileOwner: () => Promise.resolve({ label: "marlow.42", address: "5Owner", signer: {} }),
}));
vi.mock("@features/card/domain/profile-photo.ts", () => ({
  profilePhoto: () => Promise.resolve({ bytes: new Uint8Array([1, 2, 3]), dataUrl: "data:image/jpeg;base64,PICKED" }),
  imageDataUrl: () => Promise.resolve("data:image/jpeg;base64,CHAIN"),
}));
vi.mock("qrcode", () => ({
  toDataURL: () => Promise.resolve("data:image/png;base64,QR"),
  create: () => ({ modules: { size: 21, get: () => 0 } }),
}));

const ACCOUNT = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const MEMBER: HumanityCardState = {
  kind: "member",
  activeWeeks: 4,
  lastAttendedGame: 42,
  attendanceHistory: 0xff,
  window: 8,
};

beforeEach(() => {
  resetProfileStoreForTests();
  window.localStorage.clear();
  useDebugStore.setState({ cardHidden: false });
  chain.readAvatar.mockReset().mockResolvedValue({ kind: "stale", message: "offline" });
  chain.publishAvatar.mockReset().mockResolvedValue({ ok: true, cid: "bafknew" });
  chain.writePocketProfile.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Home({ state, qrPayload = ACCOUNT }: { state: HumanityCardState; qrPayload?: string | null }) {
  const profile = useHomeProfile({ state, accountAddress: ACCOUNT }, "marlow.42");
  return (
    <>
      <MemberHomeScreen
        state={state}
        accountAddress={ACCOUNT}
        {...profile.home}
        game={null}
        gamePending={false}
        gameUnavailable={false}
        onOpenPrize={() => undefined}
        dailyPrizeAvailable={false}
        qrPayload={qrPayload}
      />
      {profile.editor}
    </>
  );
}

describe("the home's photo and name", () => {
  it("asks with a setup block first, and a quiet line once a name is saved", () => {
    const view = render(<Home state={MEMBER} />);
    const entry = view.getByTestId("profile-entry");
    expect(entry.hasAttribute("data-setup")).toBe(true);
    expect(entry.textContent).toContain("Add a photo and name");

    fireEvent.click(entry);
    fireEvent.change(view.getByLabelText("Display name"), { target: { value: "  Ada " } });
    fireEvent.click(view.getByRole("button", { name: "Save" }));

    expect(view.queryByTestId("profile-screen")).toBeNull();
    const line = view.getByTestId("profile-entry");
    expect(line.hasAttribute("data-setup")).toBe(false);
    expect(line.textContent).toContain("Edit profile");
    expect(view.getByTestId("card-username").textContent).toBe("Ada");
    expect(view.getByTestId("card-handle").textContent).toBe("marlow.42");

    // A later visit starts from the line, not the setup block.
    view.unmount();
    resetProfileStoreForTests();
    const again = render(<Home state={MEMBER} />);
    expect(again.getByTestId("profile-entry").hasAttribute("data-setup")).toBe(false);
  });

  it("keeps the setup block after Cancel", () => {
    const view = render(<Home state={MEMBER} />);
    fireEvent.click(view.getByTestId("profile-entry"));
    fireEvent.change(view.getByLabelText("Display name"), { target: { value: "Ada" } });
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.getByTestId("profile-entry").hasAttribute("data-setup")).toBe(true);
    expect(view.getByTestId("card-username").textContent).toBe("marlow.42");
  });

  it("asks among the things to do, under the title, then sits directly under the card once set", () => {
    const view = render(<Home state={{ kind: "caution", activeWeeks: 4, lastAttendedGame: 40, attendanceHistory: 0x0f, window: 8, misses: 1, allowedMisses: 2 }} />);
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING);

    const setup = view.getByTestId("profile-entry");
    expect(after(setup, view.getByTestId("home-notice"))).toBe(true);
    expect(setup.previousElementSibling).toBe(view.getByTestId("home-notice"));

    fireEvent.click(setup);
    fireEvent.change(view.getByLabelText("Display name"), { target: { value: "Ada" } });
    fireEvent.click(view.getByRole("button", { name: "Save" }));

    const line = view.getByTestId("profile-entry");
    expect(after(view.getByTestId("home-notice"), line)).toBe(true);
    expect(line.previousElementSibling?.className).toContain("card-wrap");
  });

  it("offers nothing before the silver card", () => {
    const view = render(<Home state={{ kind: "devicehood" }} />);
    expect(view.queryByTestId("profile-entry")).toBeNull();
  });
});

describe("the home's photo, as the public avatar", () => {
  function pickPhoto(view: ReturnType<typeof render>) {
    const input = view.container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [new File(["x"], "me.jpg", { type: "image/jpeg" })] } });
  }

  it("publishes a picked photo before it counts as saved", async () => {
    const view = render(<Home state={MEMBER} />);
    fireEvent.click(view.getByTestId("profile-entry"));
    pickPhoto(view);
    await waitFor(() => expect(view.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(view.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(view.queryByTestId("profile-screen")).toBeNull());
    expect(chain.publishAvatar).toHaveBeenCalledTimes(1);
    expect(chain.publishAvatar.mock.calls[0]![0].image).toEqual(new Uint8Array([1, 2, 3]));
    // The Pocket card's worker is told which photo to draw.
    expect(chain.writePocketProfile).toHaveBeenLastCalledWith({ displayName: "", avatarCid: "bafknew" });
    expect(view.getByTestId("profile-entry").hasAttribute("data-setup")).toBe(false);
  });

  it("keeps the editor open and saves nothing when publishing fails", async () => {
    chain.publishAvatar.mockResolvedValue({ ok: false, step: "fund", message: "The allowance was declined." });
    const view = render(<Home state={MEMBER} />);
    fireEvent.click(view.getByTestId("profile-entry"));
    pickPhoto(view);
    await waitFor(() => expect(view.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(view.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(view.getByRole("status").textContent).toBe("The allowance was declined."));
    expect(view.getByTestId("profile-screen")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.getByTestId("profile-entry").hasAttribute("data-setup")).toBe(true);
  });

  it("does not touch the chain for a name alone", () => {
    const view = render(<Home state={MEMBER} />);
    fireEvent.click(view.getByTestId("profile-entry"));
    fireEvent.change(view.getByLabelText("Display name"), { target: { value: "Ada" } });
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    expect(chain.publishAvatar).not.toHaveBeenCalled();
    // The name still reaches the Pocket card's worker.
    expect(chain.writePocketProfile).toHaveBeenLastCalledWith({ displayName: "Ada", avatarCid: null });
  });

  it("adopts the avatar the name already carries", async () => {
    chain.readAvatar.mockResolvedValue({
      kind: "found",
      cid: "bafk",
      image: { cid: "bafk", format: "jpeg", mimeType: "image/jpeg", bytes: new Uint8Array([9]) },
    });
    const view = render(<Home state={MEMBER} />);
    await waitFor(() => expect(view.getByTestId("profile-entry").hasAttribute("data-setup")).toBe(false));
    expect(view.container.querySelector(".idcard-avatar-photo")?.getAttribute("src")).toBe(
      "data:image/jpeg;base64,CHAIN",
    );
    expect(chain.writePocketProfile).toHaveBeenLastCalledWith({ displayName: "", avatarCid: "bafk" });
  });
});

describe("the home's code button", () => {
  it("puts the code in place of the blocks until Close", () => {
    const view = render(<Home state={MEMBER} />);
    fireEvent.click(view.getByTestId("qr-fab"));
    expect(view.getByTestId("qr-stage")).toBeTruthy();
    expect(view.queryByTestId("qr-fab")).toBeNull();
    expect(view.queryByTestId("profile-entry")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Close" }));
    expect(view.queryByTestId("qr-stage")).toBeNull();
    expect(view.getByTestId("qr-fab")).toBeTruthy();
    expect(view.getByTestId("profile-entry")).toBeTruthy();
  });

  it("is absent without a code to show", () => {
    const view = render(<Home state={MEMBER} qrPayload={null} />);
    expect(view.queryByTestId("qr-fab")).toBeNull();
  });
});
