// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Scarcity on a phone, after a game: the same person, on the same phone as the game lab (lab.paseo-phone.config.ts on
// Android, lab.paseo-ios.config.ts on iOS), opens the published stash.paseo ("Collectibles") in the Polkadot app, and
// the lab reads its list of pieces (scarcity-steps.ts). The phone hosts open one product per session, hence a lab of
// its own. PREVIEWNET_POC_PHONE_HOST says which phone (android, the default, or ios).
//   PRODUCT_LAB_PHONES=Pat=emulator-5590/<her lite username> PREVIEWNET_POC_PIECES_IN=<the game lab's file> \
//     product-lab test lab/previewnet-poc/phone-scarcity.feature --config lab/previewnet-poc/lab.paseo-stash.config.ts --environment live-next-v2
import { defineLab, defineSteps } from '@parity/product-lab';

const chains = ['people', 'asset-hub', 'bulletin'];
const stash = defineSteps({ id: 'stash', product: { label: 'Collectibles' }, requires: { chains }, actions: {}, assertions: {} });
const host = process.env.PREVIEWNET_POC_PHONE_HOST === 'ios' ? 'ios' : 'android';

export default defineLab({
  name: 'Paseo Next V2: a person on a phone finds her pieces in Scarcity',
  // Scarcity does not show her account: the lab opens her as the person the phone holds (product-lab 0.7.0).
  app: { label: 'Collectibles', steps: stash, chains },
  features: ['./phone-scarcity.feature'],
  environments: { fast: false, 'paseo-copy': false, 'previewnet-copy': false },
  hosts: host === 'ios'
    ? { ios: { product: 'stash.paseo', appiumUrl: process.env.APPIUM_URL ?? 'http://127.0.0.1:4723' } }
    : { android: { product: 'stash.paseo' } },
  defaultHost: host,
  live: { 'next-v2': { people: { Pat: { host } } } },
  advanced: { steps: ['./steps.ts', './scarcity-steps.ts'] },
  advancedWhy: { steps: 'The sentences are Cucumber step files shared with the other labs of this repository' },
});
