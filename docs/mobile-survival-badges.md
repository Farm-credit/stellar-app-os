# Mobile tree survival badges

The Expo planter app displays badges for a numeric planter ID. Set `EXPO_PUBLIC_API_BASE_URL`
to the web application's reachable origin before starting Expo. For a physical device,
use an address reachable from the device.

The endpoint `GET /api/planters/:planterId/survival-badges` counts active trees assigned
to that planter with a verification timestamp and a final lifecycle status of
`completed` or `failed`. Completed trees count as survivors. Pending and unverified
trees do not enter the denominator. An empty assessment has no survival rate.

| Badge              | Minimum surviving trees | Minimum survival rate |
| ------------------ | ----------------------: | --------------------: |
| Seedling Guardian  |                       1 |                   70% |
| Grove Keeper       |                      10 |                   80% |
| Centurion Forester |                     100 |                   90% |

Both thresholds must be met. Eligibility uses the unrounded rate and is recalculated
when results are loaded. Refreshing the same planter announces newly earned badges.
The endpoint returns aggregate counts only. It does not issue on-chain tokens or
persist an award history.
