// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * One product contract from the product's own sections and the fragments its
 * shared packages own. A name two parts declare in one section is an error, not
 * an override: the message names both parts, so the owner can be asked.
 */
import { METRIC_KINDS, type ContractFragment, type ContractSections, type Gap, type ProductContract, type ProductSpec, type SectionName } from "./types"
import { contractProblems } from "./validate"

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void ? I : never
/** a section of one part; an absent section is the empty record (never `{}`: lint rule no-empty-object-type) */
type Section<T, K extends SectionName> = T extends unknown ? (K extends keyof T ? NonNullable<T[K]> : Record<never, never>) : never

/** Literal section types are kept: do NOT intersect with ContractSections[K] (its string index
 *  signature turns every name helper into `string`), and take reservedEndings from P, not from
 *  ProductContract. The result is still assignable to ProductContract. */
export type Composed<P extends ProductSpec, F extends readonly ContractFragment[]> =
  Omit<ProductContract, SectionName | "reservedEndings"> &
  { readonly reservedEndings: P["reservedEndings"] } &
  { readonly [K in SectionName]: Section<P, K> & UnionToIntersection<Section<F[number], K>> }

/** The origin of every entry the product spec declares (its own sections and its reserved endings). */
const PRODUCT = "product"

/** Every section, once: a missing or unknown key here is a compile error. */
const SECTION_KEYS: Readonly<Record<SectionName, true>> = {
  journeys: true,
  failures: true,
  metrics: true,
  spans: true,
  logs: true,
  markers: true,
  screenText: true,
}
const SECTIONS = Object.keys(SECTION_KEYS) as SectionName[]

/** Identity with literal inference, so names stay literal types. */
export function defineFragment<const F extends ContractFragment>(fragment: F): F {
  return fragment
}

/**
 * Merge the product's own sections with its fragments. Throws on: a name two parts
 * declare in one section (the message names both origins), or any contractProblems().
 * `origin` records "product" or the fragment's `name` for every entry id.
 */
export function composeContract<const P extends ProductSpec, const F extends readonly ContractFragment[]>(
  spec: P,
  fragments: F,
): Composed<P, F> {
  const parts: ReadonlyArray<{ origin: string; sections: Partial<ContractSections> }> = [
    { origin: PRODUCT, sections: spec },
    ...fragments.map((fragment) => ({ origin: fragment.name, sections: fragment })),
  ]
  const partNames = new Set<string>()
  for (const part of parts) {
    if (partNames.has(part.origin)) {
      throw new Error(`composeContract: two parts are named "${part.origin}"; a fragment's name must be unique and must not be "${PRODUCT}"`)
    }
    partNames.add(part.origin)
  }

  const merged = {} as Record<SectionName, Record<string, unknown>>
  const owners = {} as Record<SectionName, Map<string, string>>
  for (const section of SECTIONS) {
    merged[section] = {}
    owners[section] = new Map()
    for (const part of parts) {
      for (const [name, decl] of Object.entries(part.sections[section] ?? {})) {
        const earlier = owners[section].get(name)
        if (earlier !== undefined) {
          throw new Error(`composeContract: ${section} "${name}" is declared by both ${earlier} and ${part.origin}`)
        }
        owners[section].set(name, part.origin)
        merged[section][name] = decl
      }
    }
  }
  const sections = merged as unknown as ContractSections
  const ownerOf = (section: SectionName, name: string): string => owners[section].get(name) ?? PRODUCT

  const gaps: Gap[] = [...(spec.gaps ?? []), ...fragments.flatMap((fragment) => fragment.gaps ?? [])]
  const contract: ProductContract = {
    version: 1,
    product: spec.product,
    surfaces: spec.surfaces,
    scopeAttrs: spec.scopeAttrs,
    reservedEndings: spec.reservedEndings,
    wire: spec.wire,
    ...sections,
    gaps,
    origin: originOf(sections, Object.keys(spec.reservedEndings), ownerOf),
  }
  const problems = contractProblems(contract)
  if (problems.length > 0) {
    throw new Error(`composeContract: the contract of "${spec.product}" has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`)
  }
  // the object is the merge Composed describes; TypeScript cannot follow the merge loop
  return contract as unknown as Composed<P, F>
}

/** The part that declared each entry id. A journey's endings and steps are its part's; the
 *  reserved endings, which the product's runtime sets on every journey, are the product's. */
function originOf(
  sections: ContractSections,
  reserved: readonly string[],
  ownerOf: (section: SectionName, name: string) => string,
): Record<string, string> {
  const origin: Record<string, string> = {}
  for (const [journey, decl] of Object.entries(sections.journeys)) {
    const owner = ownerOf("journeys", journey)
    origin[`journey:${journey}`] = owner
    for (const ending of Object.keys(decl.endings)) origin[`ending:${journey}/${ending}`] = owner
    for (const ending of reserved) origin[`ending:${journey}/${ending}`] ??= PRODUCT
    for (const step of [...decl.steps, ...(decl.stepPatterns ?? [])]) origin[`step:${journey}/${step}`] = owner
  }
  for (const name of Object.keys(sections.spans)) origin[`span:${name}`] = ownerOf("spans", name)
  for (const name of Object.keys(sections.failures)) origin[`failure:${name}`] = ownerOf("failures", name)
  for (const [name, decl] of Object.entries(sections.metrics)) {
    for (const kind of METRIC_KINDS) {
      if (decl[kind] !== undefined) origin[`metric:${kind}/${name}`] = ownerOf("metrics", name)
    }
  }
  for (const name of Object.keys(sections.logs)) origin[`log:${name}`] = ownerOf("logs", name)
  for (const name of Object.keys(sections.markers)) origin[`marker:${name}`] = ownerOf("markers", name)
  for (const name of Object.keys(sections.screenText)) origin[`text:${name}`] = ownerOf("screenText", name)
  return origin
}
