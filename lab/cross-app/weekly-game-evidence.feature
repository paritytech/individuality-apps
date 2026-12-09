# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@environment:recording
Feature: Verify a captured two-player Humanity and Jollity journey
  @weekly-renewal
  Scenario: The ticket check rejects the game 366 capture
    Then the renewal check rejects player B’s successful sign-up for its missing draw ticket

  @weekly-peer-results
  Scenario: Players registered through Humanity see each other and both score
    Then the captured game contains reciprocal peer video and positive finalized scores for both Humanity players
