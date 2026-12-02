# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@environment:recording
Feature: Verify a captured two-player Humanity and Jollity journey
  @weekly-renewal
  Scenario: Both returning players renew without a tap and enter the next draw
    Then the captured renewal window contains one ticketed sign-up per player and promotion lands first when due

  @weekly-peer-results
  Scenario: Players registered through Humanity see each other and both score
    Then the captured game contains reciprocal peer video and positive finalized scores for both Humanity players
