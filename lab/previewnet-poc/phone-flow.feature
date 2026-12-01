# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-play @phone-flow
Feature: A person on a phone goes the whole way of a live game on Paseo Next V2, and the chain agrees with her pages
  The game scenario and what follows it, held against the chains: her sign-up in Jollity, the game, the draw
  (her coin where her sign-up entered it, a hold where it did not) and the collectables' book. What the other
  players made of her is kept with the run and not judged: a bot is voted on by real people. Her book's pieces are
  not counted against her credits: Jollity's build of 1 December 2026 counts no pieces and shows no total, so the
  sentence for it ("{actor}'s book held a piece for each collectable the chain awarded her") is out of the scenario.

  @step-limit:85m
  Scenario: Pat signs up in Jollity, plays, goes on after the game, and the chain holds what her pages showed
    Given Pat is a new actor
    And the next game is open for sign-up
    When Pat allows DIM2 its permissions
    And Pat registers for the game in DIM2
    And Pat plays the game and votes for the people she sees
    Then Pat's report of the game is finalized
    And Pat holds on the draw and closes the book on her collectables
    And Pat's part in the draw is what the chain holds
    And the chain's record of Pat in the game is kept
