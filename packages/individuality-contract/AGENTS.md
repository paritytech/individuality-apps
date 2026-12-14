# @individuality/contract

A product's reliability contract, declared once: its journeys and how each
can end, its failure kinds with the rules that make one expected or worth an
issue, its metrics, spans, Logs records, debug-log markers and screen text,
how those names reach Sentry, and the gaps it knows about (`types.ts`).
Around it: the one id scheme every report keys its entries by (`ids.ts`), the
failure rules as functions (`rules.ts`), and type-level helpers that turn a
contract into literal name unions (`names.ts`).

Rules, as for every `packages/individuality-*` package (root `AGENTS.md`,
"Shared packages"):

- **No product's package.** Nothing here imports `@jollity/*` or `@humanity/*`:
  the products depend on these packages, never the reverse.
- **Framework-free and host-free.** No React, and no call into the host SDK
  (its types at most). What only a product can reach comes in as arguments,
  and the product keeps its own words.
- **A named surface.** `index.ts` names what it exports, never `export *`:
  a helper only this package uses stays out of it.
- **Peers, not copies.** papi and the Parity SDKs are peer dependencies, so
  a product hands in its own instance; only pure libraries are dependencies.
- **Every importer's checks.** CI (`.github/workflows/ci.yml`) runs both
  products' checks on every pull request. Before you push, run the tests of
  every product that imports the package (`npm test` for Jollity,
  `npm run humanity:test` for Humanity).

Rules for this package:

- **Pure data and functions; no I/O.** Nothing here reads files, the network,
  storage, a clock or the environment. A caller hands in what it needs.
- **Every product's compiler.** A product compiles this source under its own
  tsconfig. Humanity's (`apps/humanity-app/tsconfig.json`) has no library
  newer than ES2022 and adds `noUnusedLocals`, `noUnusedParameters` and
  `noFallthroughCasesInSwitch`. This package's `lib` is `["ES2022"]`, so an
  ES2023 API (`toSorted`, `findLast`, `toReversed`) fails
  `npm run typecheck -w @individuality/contract` first; keep the three flags'
  rules by hand.
- **One id scheme.** An entry's id is `<section>:<name>`, with `/` between a
  parent and its child (`ending:<journey>/<ending>`, `step:<journey>/<step>`,
  `metric:<kind>/<name>`). A name never holds `:`, `/`, `#` or whitespace.
  Reports, gaps and bot guards store these ids: change `ids.ts` and
  `ids.test.ts` together.
- **No empty object type.** Write `Record<never, never>`, never `{}`: the root
  lint config turns on `@typescript-eslint/no-empty-object-type` as an error.
