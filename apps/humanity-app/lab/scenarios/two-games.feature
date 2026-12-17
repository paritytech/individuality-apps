# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@environment:paseo-copy
Feature: Weekly registration after playing together
  Scenario: Two returning players enter the next game's draw on open
    Given two independently hosted Humanity players on the same owned fork
    When both players register in Humanity and attend the first game together
    Then opening each card once enters that player in the next game and its draw
