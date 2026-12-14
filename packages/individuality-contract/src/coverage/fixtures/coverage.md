<!-- An invented example: renderCoverageMarkdown(coverage.json), pinned by render.test.ts. No real product, run or Sentry data. -->
# Contract coverage: invented-example

- Generated: 2026-12-08T05:30:00.000Z
- Contract digest: `5d1c9a0e`
- Inputs: machines: 2 reports; exercised: run 1000001 attempt 2, 1 stale result; bot rows: unavailable (the nightly sent no bot telemetry); seen: 14d in production

## Headline

Complete: 5 of 14 (35.7%). Complete or gapped: 6.

- Reached 2/4
- Exercised 7/14
- Seen 7/12

## Endings

### Journey `open`

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `ending:open/interrupted` | product | — | yes | yes |
| `ending:open/shown` | product | yes | yes | yes |
| `ending:open/stalled` | product | gap: the open machine has no stall timer | no | yes |

Journey-level guards (they set no cell):

- `invented-wifi#g1` (positive): pass

### Journey `play`

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `ending:play/interrupted` | product | — | unknown | unknown |
| `ending:play/lost` | product | yes | failing | yes |
| `ending:play/won` | product | no | yes | gap: only the test build sends it |

Journey-level guards (they set no cell):

- `invented-reload#g4` (negative): fail
- `invented-reload#g5` (positive): pending
- `invented-wifi#g3` (positive): not-evaluated

## Steps

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `step:open/load` | product | — | yes | yes |
| `step:play/round.{n}` | product | — | gap: no bot plays more than one round | yes |

## Spans

None.

## Failures

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `failure:link-lost` | @invented/link | — | unknown | no |

## Metrics

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `metric:distribution/app.ready_ms` | product | — | yes | yes |
| `metric:counter/link.retries` | @invented/link | — | no | gap: sent only when \`debug\` is on |

## Logs

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `log:link.summary` | @invented/link | — | yes | unknown |

## Markers

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `marker:ready-line` | product | — | yes | — |

## Screen text

| Entry | Origin | Reached | Exercised | Seen |
| :-- | :-- | :-- | :-- | :-- |
| `text:lobby-title` | product | — | no | — |

## Not in the contract

| Source | Section | Name | Detail | Expected |
| :-- | :-- | :-- | :-- | :-- |
| seen | ending | `ending:play/abandoned` | bucket 1-9 in 14d | yes |
| bot-rows | metric | `metric:counter/link.retry_count` | bucket 10-99 in run 1000001 | no |
| exercised | log | `log:link.detail` | named by guard invented-wifi#g7 | no |

## Stale gaps

| Gap | Why |
| :-- | :-- |
| `gap:ready-line-no-bot` | it explains the Exercised cell of marker:ready-line, which is yes |
