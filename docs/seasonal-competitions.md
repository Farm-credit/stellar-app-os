# Seasonal competitions (Issue #1159)

Quarterly seasonal competitions by region: sponsors are ranked within their
region by trees sponsored during the calendar-quarter (UTC) season window,
and the top three ranks in each region win prizes.

## Prizes

| Rank | Prize |
| --- | --- |
| 1 | Regional champion merchandise bundle and exclusive tree species access |
| 2 | Runner-up merchandise bundle |
| 3 | Exclusive tree species access |

Ties share a rank and that rank's prize (standard competition ranking).
While a season is active prizes are provisional (`prizeFinal: false`); once
the season ends they are final.

## API

`GET /api/gamification/seasonal-competitions`

- `?season=YYYY-Qn` — default: current quarter
- `&region=Africa|Asia|Europe|Latin America|North America|Oceania` — default: all regions
- `&limit=1..100` — entries per region, default 25

Returns the season window and status (`upcoming` / `active` / `ended`), the
prize table, per-region leaderboards with totals and leader, and overall
totals. Invalid parameters return `400 { error, details }`.

Implementation: `lib/gamification/seasonal-competitions.ts` (pure logic over
the sponsorship events from `lib/leaderboard/sponsorshipStore`, the same
source as the live sponsor leaderboard).

Tests: `pnpm exec vitest run lib/gamification/__tests__/seasonal-competitions.test.ts app/api/gamification/seasonal-competitions/route.test.ts`
