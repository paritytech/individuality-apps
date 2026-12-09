# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-play @phone-notified
Feature: A person whose phone called her to the game plays it on Paseo Next V2, and the chain agrees with her pages
  The second half of the notified scenario (android-phone-bot.sh notified). She signed up in a lab of its own
  (phone-sign-up.feature), put the phone away asleep, and came back when the game's reminder called her
  (ci/notified-join.mts, which judges whether she was in time). This lab takes her Jollity as the tap left it,
  in the waiting room or the game already, and goes on as phone-flow.feature does after its sign-up. Her game
  account comes from the sign-up lab (PREVIEWNET_POC_ACCOUNT_IN): no home names it once the game is near.

  @step-limit:85m
  Scenario: Pat plays the game her phone called her to, goes on after it, and the chain holds what her pages showed
    Given Pat is a new actor
    When Pat plays the game and votes for the people she sees
    Then Pat's report of the game is finalized
    And Pat holds on the draw and closes the book on her collectables
    And Pat's part in the draw is what the chain holds
    And Pat's book held a piece for each collectable the chain awarded her
    And the chain's record of Pat in the game is kept
