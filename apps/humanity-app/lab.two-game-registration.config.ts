// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { defineLab } from '@parity/product-lab';
import { freshPaseoCopy } from '../../lab/shared/fresh-copy.ts';
import { keepBundle } from '../../lab/shared/bundle.ts';
import { weeklyGameSessions } from './lab/scenarios/two-game-session.ts';

keepBundle();
export default defineLab({
  name: 'Two weekly games with a draw',
  environments: { 'paseo-copy': freshPaseoCopy() },
  defaultEnvironment: 'paseo-copy',
  apps: { peopl: { label: 'Humanity source', requires: { chains: ['people', 'asset-hub', 'bulletin'], services: ['identity-backend'] } } },
  features: ['lab/scenarios/two-games.feature'],
  steps: ['lab/scenarios/two-games.steps.ts'],
  sessions: weeklyGameSessions,
});
