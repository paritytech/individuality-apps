// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest"
import { humanizeArchetype, itemTitle } from "./names"

const item = (name: string | null, archetype?: string) => ({
  name,
  attributes: archetype === undefined ? {} : { archetype },
})

describe("items are titled as Collectibles titles them", () => {
  // the 16 items of Sports, Coffee and Tea and Jobs on Paseo Next V2 whose archetype alone named them wrongly (#262)
  it.each([
    ["Jobs", "dj", "DJ"],
    ["Jobs", "qa-tester", "QA Tester"],
    ["Jobs", "ui-designer", "UI Designer"],
    ["Jobs", "youtuber", "YouTuber"],
    ["Jobs", "actor", "Stage Actor"],
    ["Jobs", "actor", "Period Drama Actor"],
    ["Jobs", "carpenter", "Bench Carpenter"],
    ["Jobs", "carpenter", "Framing Carpenter"],
    ["Jobs", "doctor", "Family Doctor"],
    ["Jobs", "doctor", "Hospital Doctor"],
    ["Jobs", "electrician", "Installation Electrician"],
    ["Jobs", "electrician", "Maintenance Electrician"],
    ["Jobs", "scientist", "Research Scientist"],
    ["Jobs", "scientist", "Chemist"],
    ["Sports", "ice-hockey", "Ice Hockey Breakaway"],
    ["Sports", "ice-hockey", "Ice Hockey Scramble"],
  ])("titles a %s item of archetype %s by its own name %s", (collection, archetype, name) => {
    expect(itemTitle(item(name, archetype), collection)).toBe(name)
  })

  it("titles an item by its archetype when its name is only the collection's, which the SDK inherits", () => {
    expect(itemTitle(item("Coffee and Tea", "greek-coffee"), "Coffee and Tea")).toBe("Greek Coffee")
  })

  it("titles an item by its archetype when it has no name at all", () => {
    expect(itemTitle(item(null, "american-football"), "Sports")).toBe("American Football")
    expect(itemTitle(item("", "american-football"), "Sports")).toBe("American Football")
  })

  it("ignores an archetype that is not a slug, as Scarcity does", () => {
    expect(itemTitle(item(null, "Ice Hockey"), "Sports")).toBe("Sports")
    expect(itemTitle(item(null, "ice_hockey"), "Sports")).toBe("Sports")
    expect(itemTitle(item(null, ""), "Sports")).toBe("Sports")
  })

  it("falls back to the collection's name, then to nothing", () => {
    expect(itemTitle(item("Sports"), "Sports")).toBe("Sports")
    expect(itemTitle({ name: null, attributes: null }, "Sports")).toBe("Sports")
    expect(itemTitle(undefined, "Sports")).toBe("Sports")
    expect(itemTitle(undefined, null)).toBeUndefined()
    expect(itemTitle(item(null), "")).toBeUndefined()
  })

  it("keeps an own name as written when the collection has no name", () => {
    expect(itemTitle(item("YouTuber", "youtuber"), null)).toBe("YouTuber")
  })
})

describe("archetype slugs read as words", () => {
  it("capitalises each hyphenated part and keeps the rest of it", () => {
    expect(humanizeArchetype("ice-hockey")).toBe("Ice Hockey")
    expect(humanizeArchetype("4x4-rally")).toBe("4x4 Rally")
    expect(humanizeArchetype("-double--dash-")).toBe("Double Dash")
  })
})
