// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The debug gate must remove both the diagnostic route and its only user path. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as TanStackRouter from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

const layout = vi.hoisted(() => ({ path: "/", weekly: vi.fn(() => null) }));
vi.mock("@features/card/hooks/weekly-game-session.tsx", async (original) => ({ ...(await original<object>()), WeeklyGameSession: layout.weekly }));
vi.mock("@features/prize/hooks/use-sweep-stranded-prizes.ts", () => ({ useSweepStrandedPrizes: () => {} }));
vi.hoisted(() => {
  vi.stubEnv("VITE_DEBUG_PANEL", "false");
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackRouter>();
  return { ...actual, useLocation: () => ({ pathname: layout.path, search: {} }), createHashHistory: actual.createMemoryHistory };
});

import { RootLayout } from "@app/router/layouts.tsx";
import { router, routeTree } from "@app/router/index.tsx";

/** The leaf route a path resolves to, which is what the user ends up seeing. */
function matchedRouteId(path: string): string | undefined {
  return router.matchRoutes(path).at(-1)?.routeId;
}

describe("status route", () => {
  it("omits the diagnostic route when diagnostics are disabled", () => {
    expect(
      (routeTree.children ?? []).map((route) => route.path),
    ).not.toContain("/status");
  });

  it("falls the gated-out diagnostic path through to the catch-all", () => {
    expect(matchedRouteId("/status")).toBe("/$");
  });

  it.each(["/status", "/debug"])("keeps live card reads and registration at %s", (path) => {
    expect(matchedRouteId(path)).toBe("/$");
    layout.path = path;
    renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RootLayout)));
    expect(layout.weekly).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true, register: true }), undefined);
  });

  it("falls an unknown path through to the catch-all", () => {
    expect(matchedRouteId("/unknown/deep/path")).toBe("/$");
  });

  it("renders the card screen from the catch-all, not a not-found screen", () => {
    // Component identity is the contract: whatever "/" shows, an unmatched
    // path shows too. A redirect could silently not run; a match cannot.
    expect(router.routesById["/$"].options.component).toBe(
      router.routesById["/"].options.component,
    );
    expect(router.routesById["/$"].options.component).toBeTypeOf("function");
  });

  it("still resolves the card route itself", () => {
    expect(matchedRouteId("/")).toBe("/");
  });
});
