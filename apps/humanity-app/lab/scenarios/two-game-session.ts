// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import type { SessionContext } from '@parity/product-lab';
import { crossAppSessions } from '../../../../lab/shared/session.ts';

/** A camera-equipped runner can display both real games and accept player input.
 * The pinned cross-app adapter otherwise selects headless Chromium with a test camera. */
export function weeklyGameSessions(context: SessionContext) {
  const browsers = context.browsers;
  if (!browsers || process.env.WEEKLY_ATTENDED_RUN !== '1') return crossAppSessions(context);
  return crossAppSessions({ ...context, browsers: {
    prerequisites: browsers.prerequisites?.bind(browsers),
    launch(options) {
      return browsers.launch({ ...options, headless: false, args: options?.args?.filter(arg =>
        arg !== '--use-fake-device-for-media-stream' && arg !== '--use-fake-ui-for-media-stream') });
    },
  } });
}
