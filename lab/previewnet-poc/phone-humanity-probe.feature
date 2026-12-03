# Copyright 2026 Parity Technologies (UK) Ltd.
# SPDX-License-Identifier: GPL-3.0-or-later

@phone-humanity-probe
Feature: What Humanity shows on a phone, beside the chain (a probe)
  A probe, not a scenario of the product: on a host with Pocket, Humanity's page hides its own card (the host draws it
  in its Pocket), so the checks of a phone scenario are written from what the page still shows. Nothing is signed.

  Scenario: The lab reads Pat's Humanity page and her standing on chain
    Given Pat is a new actor
    Then the lab reads Pat's Humanity page beside the chain
