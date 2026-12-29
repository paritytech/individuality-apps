// @vitest-environment jsdom
// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The newcomer's word on Membership: Learn more opens the Jollity chat at
 *  its deep link, every outcome of the host is logged, and when the host
 *  will not open it a line says where to find the chat. */
import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ navigateTo: vi.fn() }));

vi.mock("@humanity/shared/chain/host-api.ts", () => ({ navigateTo: mocks.navigateTo }));

import { BecomeMember } from "@features/card/components/BecomeMember.tsx";
import { LEARN_MORE, MEMBERSHIP, MEMBERSHIP_LINE, OPEN_THE_CHAT, openJollityChat } from "@features/card/domain/become-member.ts";
import { jollityChatUrl } from "@humanity/shared/chain/jollity-chat.ts";
import { resolveNetwork } from "@humanity/shared/chain/networks.ts";
import { envConfig } from "@humanity/shared/config/env.ts";

beforeEach(() => {
  mocks.navigateTo.mockReset();
});
afterEach(cleanup);

describe("openJollityChat", () => {
  it("opens the chat of this build's network at its deep link", async () => {
    mocks.navigateTo.mockResolvedValue({ ok: true, value: undefined });
    await expect(openJollityChat()).resolves.toBe(true);
    const url = jollityChatUrl(resolveNetwork(envConfig.chain.network));
    expect(mocks.navigateTo).toHaveBeenCalledWith(url);
    expect(url).toMatch(/^polkadotapp:\/\/chat\?chatId=[0-9A-F]+&id=1:[^&]+&force=true$/);
  });

  it("reads a host that refuses, or throws, as not opened", async () => {
    mocks.navigateTo.mockResolvedValue({ ok: false, error: { tag: "Unsupported" } });
    await expect(openJollityChat("polkadotapp://chat?chatId=AB")).resolves.toBe(false);
    mocks.navigateTo.mockRejectedValue(new Error("no host"));
    await expect(openJollityChat("polkadotapp://chat?chatId=AB")).resolves.toBe(false);
  });
});

describe("BecomeMember", () => {
  it("says what Membership brings and opens the chat on Learn more", async () => {
    const open = vi.fn(async () => true);
    const view = render(createElement(BecomeMember, { open }));
    expect(view.getByText(MEMBERSHIP)).toBeTruthy();
    expect(view.getByText(MEMBERSHIP_LINE)).toBeTruthy();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: LEARN_MORE }));
    });
    expect(open).toHaveBeenCalledOnce();
    expect(view.queryByText(OPEN_THE_CHAT)).toBeNull();
  });

  it("says where to find the chat when the host will not open it, and drops the line once it does", async () => {
    const open = vi.fn(async () => false);
    const view = render(createElement(BecomeMember, { open }));
    const button = view.getByRole("button", { name: LEARN_MORE });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(view.getByText(OPEN_THE_CHAT)).toBeTruthy();
    open.mockResolvedValue(true);
    await act(async () => {
      fireEvent.click(button);
    });
    expect(view.queryByText(OPEN_THE_CHAT)).toBeNull();
  });

  it("opens the chat through the host by default", async () => {
    mocks.navigateTo.mockResolvedValue({ ok: false, error: { tag: "Unsupported" } });
    const view = render(createElement(BecomeMember));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: LEARN_MORE }));
    });
    expect(mocks.navigateTo).toHaveBeenCalledOnce();
    expect(view.getByText(OPEN_THE_CHAT)).toBeTruthy();
  });
});
