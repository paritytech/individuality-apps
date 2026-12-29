# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@environment:paseo-copy @A1
Feature: First game registration survives another tab and a reload
  Scenario: A first-time player gives consent once during registration
    Given the lab drains imported games before the scenario
    And Ada is a new actor
    And the lab schedules a game playing in 360 seconds with short phases
    And the lab funds Ada's game account
    And the lab funds Ada's name-link deposit on Asset Hub
    Then one Register tap keeps Ada registered in two tabs and after a reload
