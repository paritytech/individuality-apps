// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineLab } from '@parity/product-lab';
import { freshPaseoCopy } from '../../lab/shared/fresh-copy.ts';
import { keepBundle } from '../../lab/shared/bundle.ts';
import { humanityScenarioSessions } from '../../lab/shared/session.ts';

keepBundle();
export default defineLab({
  name: 'Humanity weekly registration',
  environments: { 'paseo-copy': freshPaseoCopy() },
  defaultEnvironment: 'paseo-copy',
  apps: { peopl: { label: 'Humanity source', requires: { chains: ['people', 'asset-hub', 'bulletin'], services: ['identity-backend'] } } },
  features: ['lab/scenarios/first-game-tabs.feature'],
  steps: ['lab/scenarios/steps.ts', '../../lab/cross-app/steps.ts', 'lab/scenarios/first-game-tabs.steps.ts'],
  sessions: humanityScenarioSessions,
});
