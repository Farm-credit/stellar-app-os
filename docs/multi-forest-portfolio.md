# Multi-forest sponsor portfolio (#1707)

The sponsor centre overview and portfolio tabs share one aggregation of
attributed tree records. Project colours identify the map markers and
project filters. Project cards and paginated tree links work without
map interaction. Missing coordinates never remove trees from totals.
Species are deduplicated across projects. CO₂ is the annual estimate for
planted, verified and completed trees; funded and failed trees contribute
zero. Mean health is computed across individual available observations,
not across project averages; coverage and missing observations are shown.

## Data limitations

GET /api/sponsor/forest-portfolio?sponsor=ADDRESS serves public demo
registry data, not authenticated private holdings. The current registry
uses mock records; no verified live wallet-to-project/tree join is wired
to it. The adapter matches explicit NFT owner or a named demo profile
with the corresponding registry sponsorName, never a wallet hash or
generic portfolio fallback. Unknown wallets show an empty state.
The existing field-health store includes seeded observations, which the
UI explicitly labels as demo data. No invented protected-area totals
or verification claims are shown. Existing rewards and report tabs and
the separate project protection component are untouched. The overview's
hardcoded footprint, loyalty summary and alerts are replaced by the same
scoped portfolio; real loyalty/alert summaries can be integrated separately.
Tree links use existing public detail pages and fuzzed coordinates.

Production data integration and full-size map performance verification
remain necessary. No dependencies or lockfiles are changed.

Run focused tests:
`pnpm exec vitest run lib/portfolio/multi-forest.test.ts components/organisms/SponsorImpact/SponsorImpactHub.test.tsx`.
