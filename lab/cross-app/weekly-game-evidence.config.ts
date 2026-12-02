// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineLab } from "@parity/product-lab";

export default defineLab({
  name: "Replay observed weekly games",
  environments: {
    recording: {
      label: "Recorded observations",
      offer: { local: true, chains: [] },
      start: async () => ({ close: async () => {} }),
    },
  },
  defaultEnvironment: "recording",
  apps: {},
  features: ["weekly-game-evidence.feature"],
  steps: ["weekly-game-evidence.steps.ts"],
  sessions: async () => ({
    name: "Recorded weekly games", provider: "recording", provenance: { source: "captured game observations" }, actors: () => [], scenarios: [],
    observe: async () => { throw Error("Recorded observations have no interactive actors"); },
    close: async () => {},
  }),
});
