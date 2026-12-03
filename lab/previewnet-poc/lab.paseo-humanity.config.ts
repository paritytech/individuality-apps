// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Humanity on a phone, around a game: the same person, on the same phone as the game lab (lab.paseo-phone.config.ts on
// Android, lab.paseo-ios.config.ts on iOS), opens the published peopl.paseo ("Humanity") in the Polkadot app, and the
// lab reads its page (humanity-phone-steps.ts). The phone hosts open one product per session, hence a lab of its own.
// PREVIEWNET_POC_PHONE_HOST says which phone (android, the default, or ios); PREVIEWNET_POC_GAME_ACCOUNT names her
// game account, which Humanity's page does not show on a phone.
//   PRODUCT_LAB_PHONES=Pat=emulator-5590/<her lite username> PREVIEWNET_POC_GAME_ACCOUNT=<her Jollity's account> \
//     product-lab test lab/previewnet-poc/phone-humanity.feature --config lab/previewnet-poc/lab.paseo-humanity.config.ts --environment live-next-v2
import { defineLab, defineSteps } from '@parity/product-lab';
import { nextGame } from './next-game.ts';

const chains = ['people', 'asset-hub', 'bulletin'];
const humanity = defineSteps({ id: 'peopl', product: { label: 'Humanity' }, requires: { chains }, actions: { nextGame }, assertions: {} });
const host = process.env.PREVIEWNET_POC_PHONE_HOST === 'ios' ? 'ios' : 'android';

export default defineLab({
  name: 'Paseo Next V2: a person on a phone in Humanity, around her game',
  app: { label: 'Humanity', steps: humanity, chains },
  features: ['./phone-humanity.feature', './phone-humanity-after.feature', './phone-humanity-probe.feature'],
  environments: { fast: false, 'paseo-copy': false, 'previewnet-copy': false },
  hosts: host === 'ios'
    ? { ios: { product: 'peopl.paseo', appiumUrl: process.env.APPIUM_URL ?? 'http://127.0.0.1:4723' } }
    : { android: { product: 'peopl.paseo' } },
  defaultHost: host,
  live: { 'next-v2': { people: { Pat: { host } } } },
  advanced: { steps: ['./steps.ts', './humanity-phone-steps.ts'] },
  advancedWhy: { steps: 'The sentences are Cucumber step files shared with the other labs of this repository' },
});
