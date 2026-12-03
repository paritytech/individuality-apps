# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-humanity
Feature: Before her game, a person on a phone signs up in Humanity, and Humanity shows her standing as the chain holds it
  The first part of the whole flow on a phone: Humanity ("peopl.paseo") before the game. Its page hides its own card
  on a phone (the host draws it in its Pocket, out of the lab's reach), so what is held against the chain is what the
  page still shows: the card state, the line under the card, and the next game. Then she signs up there, and the game
  lab that follows on the same phone (phone-flow-humanity.feature) finds her in.

  Scenario: Pat's Humanity shows her standing, and she signs up for the next game there
    Given Pat is a new actor
    Then Pat's Humanity page shows her standing on chain
    Given the next game is open for sign-up
    When Pat registers for the game in Humanity on her phone
    Then Pat's Humanity page shows her standing on chain
