# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-scarcity
Feature: After her game, a person on a phone finds her book's pieces in Scarcity
  The second half of the whole flow on a phone (phone-flow.feature is the first): the items her collectables book
  held after the game, which the chain awarded her as credits, are pieces in Scarcity ("Collectibles") on the same
  phone. Scarcity lists a credit before it is minted, the same as a minted piece, so this is what she is shown; the
  mint comes 45 days after the award, when Scarcity is open.

  Scenario: Pat opens Scarcity after her game and finds the pieces her book held
    Given Pat is a new actor
    Then Pat's Scarcity lists the pieces her book held
