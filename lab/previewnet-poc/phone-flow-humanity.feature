# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-play @phone-flow-humanity
Feature: A person on a phone who signed up in Humanity plays her game in Jollity, and the chain agrees with her pages
  The whole-flow scenario of phone-flow.feature for a person whose sign-up was made in Humanity, by the lab before
  this one on the same phone (phone-humanity.feature): Jollity is not asked to sign her up, it has to show her in.
  Everything after the sign-up is phone-flow.feature's: the game, the draw, the book and its credits.

  @step-limit:85m
  Scenario: Pat, signed up in Humanity, plays in Jollity, goes on after the game, and the chain holds what her pages showed
    Given Pat is a new actor
    And the next game is open for sign-up
    When Pat allows DIM2 its permissions
    Then Pat's DIM2 home shows her registered
    When Pat plays the game and votes for the people she sees
    Then Pat's report of the game is finalized
    And Pat holds on the draw and closes the book on her collectables
    And Pat's part in the draw is what the chain holds
    And Pat's book held a piece for each collectable the chain awarded her
    And the chain's record of Pat in the game is kept
