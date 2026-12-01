# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-play @phone-flow
Feature: A person on a phone goes the whole way of a live game on Paseo Next V2, and the chain agrees with her pages
  The game scenario and what follows it, held against the chains: her sign-up in Jollity, the game, the draw
  (her coin where her sign-up entered it, a hold where it did not), the collectables' book, and a piece in it for
  each credit the game awarded her. Jollity shows no total of its own (1 December 2026): the lab counts the book's
  items itself and keeps their names, for the step that later finds them in Scarcity. What the other players made
  of her is kept with the run and not judged: a bot is voted on by real people.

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
    And Pat's book held a piece for each collectable the chain awarded her
    And the chain's record of Pat in the game is kept
