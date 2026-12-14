# @individuality/contract

A product's reliability contract: what it declares once about its expected
behaviour, so that tests, bots, telemetry checks and reports read one list
instead of keeping their own. A contract holds the product's journeys and how
each can end (and whether the player got what the journey is for), its
failure kinds with the rules that make one expected or worth an issue, its
metrics (kind, unit, attributes, meaning, thresholds), the spans that are not
journeys, its Logs records, the debug-log markers and screen text the bots
read, how those names reach Sentry, and the gaps it knows about. It depends on
no product's package.

## Entry points

`.` (`src/index.ts`):

- `types.ts`: `ProductContract` and its parts (`JourneyDecl`, `EndingDecl`,
  `FailureDecl`, `ReasonRule`, `ActionableRule`, `MetricDecl`,
  `MetricKindDecl`, `ThresholdDecl`, `SpanDecl`, `LogDecl`, `MarkerDecl`,
  `ScreenTextDecl`, `Gap`, `GapKind`, and `Wire` with `JourneyWire`,
  `FailureWire`, `MetricsWire` and `LogsWire`), `ContractFragment`,
  `ProductSpec`, and `METRIC_KINDS`.
- `ids.ts`: the id scheme (`EntryId`, `parseEntryId`, `sectionOfId`,
  `SECTION_OF`), every id a contract declares (`entryIds`), the rows of a
  coverage report and which of their cells apply (`coverageRows`,
  `applicable`), and `stableJson`, `fnv1a32` and `contractDigest`.
- `rules.ts`: `isExpectedBy`, `isActionableBy`, `ruleHolds` and
  `actionableHolds`, the failure policy a contract declares.
- `names.ts` (types only): `JourneyName`, `EndingName`,
  `ReservedEndingName`, `StepName`, `FailureKindOf`, `MetricName`, `UnitOf`,
  `LogName`, and `IsEqual` and `Assert` for compile-time checks in tests.

`./docs` (`src/docs/index.ts`): `renderMetricsDoc`, `metricsDocProblems`
and `parseMetricsDocTables`, with the types `MetricsDocSections` and
`ParsedMetricRow`. They render a contract's metrics into a hand-kept
markdown template, one uniform table per `{{metrics:<section-id>}}` line,
and parse such tables back (a hand-written catalogue's too), so a
transcription can be compared with the contract. It is a subpath of its
own because only a docs script and its tests need it.

`./coverage` (`src/coverage/index.ts`): `buildCoverage`, with the types
`CoverageInput`, `CoverageFile`, `CoverageRow`, `CellState`, `CellValue`,
`MachineEndingsInput`, `SeenEvidence`, `SeenEntry` and `SeenBucket`. It
joins the machine tests' endings, a bot run's guards, the bots' own Sentry
rows and production Sentry counts into one row per contract entry, with
three cells: Reached, Exercised and Seen. A cell whose evidence could not
be read is `unknown`, never `no`. A declared gap explains a `no` or an
`unknown` (Reached: `no-machine`; Exercised: `no-bot`, `not-emitted`;
Seen: `no-production-signal`) and never hides `failing`. It is a subpath
of its own because only the coverage CLI, the crew site and their tests
need it.
`renderCoverageMarkdown` writes a `CoverageFile` as the markdown report a
CI job summary shows: one table per section, cells without their evidence.

### Entry ids

| Section | Id |
| :-- | :-- |
| journey | `journey:<journey>` |
| ending | `ending:<journey>/<ending>`, the contract's reserved endings under every journey |
| step | `step:<journey>/<step>`; a step pattern keeps its `{n}` (`step:game/round.{n}`) |
| span | `span:<name>` |
| failure | `failure:<kind>` |
| metric | `metric:<kind>/<name>`, kind `counter`, `distribution` or `gauge` |
| log | `log:<name>` |
| marker | `marker:<key>` |
| text | `text:<key>` |

A name never holds `:`, `/`, `#` or whitespace. `entryIds` lists the sections
in this order and each section's names in code-unit order (a metric's kinds
together, under its name).

## Used by

No workspace imports it yet.

## Status

The package is `"private": true` and is consumed as TypeScript source from
this npm workspace (its exports point at `src/*.ts`); it is not published to
npm. It has no dependencies and no peer dependencies.

Rules for changing this package: [`AGENTS.md`](AGENTS.md).

## Testing

From the repository root:

```bash
npm test -w @individuality/contract
npm run typecheck -w @individuality/contract
```

`npm run test:shared` runs the tests of every `individuality-*` package.
