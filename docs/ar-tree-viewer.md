# AR tree viewer (Issue #1106 / #1668)

`/trees/[id]/ar` shows a sponsor's tree at 20-year maturity using the device
camera as a live background.

> **Current limitation:** The viewer currently renders a **2D scaled SVG camera
> overlay** (not true spatial AR or real-world surface anchoring). Real spatial
> AR requires licensed `.glb` / `.usdz` 3D assets and a 3D/AR runtime.

## What ships today

`components/organisms/ARTreeViewer/ARTreeViewer.tsx` owns the UI and camera
lifecycle, supported by focused helpers under `lib/ar/`:

- **Camera background** — `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })`
  streamed into a `<video>` element. Permission, unsupported-browser and
  runtime-failure states all fall back to a studio preview so the page is
  never blank.
- **Anchored growth overlay** — a species-agnostic SVG silhouette scaled by
  `projection.scale` (height relative to the mature tree) and pinned to a
  ground plane. The overlay leans with `deviceorientation` for parallax.
- **Canonical species-to-model resolver** (`lib/ar/models.ts`) — derives
  expected `/models/{slug}.glb` and `/models/{slug}.usdz` paths strictly from
  the 15 canonical `TREE_SPECIES` entries. `AVAILABLE_AR_MODEL_SLUGS` is
  currently empty because no licensed 3D models exist in the repository, so
  all species safely resolve to `svg-fallback`.
- **Composited screenshot capture & sharing** (`lib/ar/capture.ts`) — draws
  the active camera frame (object-cover cropped) or studio preview gradient,
  the scaled tree overlay SVG, ground shadow, and concise tree metrics onto a
  720×960 canvas, exports a PNG via `canvas.toBlob()`, and shares via the Web
  Share API (`navigator.share` + `navigator.canShare({ files })`) when
  supported, with PNG download fallback and graceful cancellation/error states.
- **20-year scrubber** — a range input from planting to maturity, with quick
  jumps (`Planting`, `+5 years`, `+10 years`, `Maturity`) plus a `Today`
  jump when the tree already has a planting date.
- **Measurements** — height, canopy width, annual and cumulative CO₂, and a
  scale comparison against a 1.75 m adult.

All projection maths lives in `lib/ar/projection.ts`, which reads the shared
deterministic growth model in `lib/tree-growth/model.ts`. Keeping the maths
outside the component means the same numbers appear in the photo timeline
(`/trees/[id]/timeline`) and here.

## Remaining requirements for true spatial AR (Issue #1668)

1. Confirm species scope (15 canonical species currently in `TREE_SPECIES` /
   `data/fao_co2_rates.csv` vs approving 5 additional species to reach 20).
2. Add licensed, mobile-optimised assets under `public/models/{slug}.glb`
   (Android Chrome / WebXR / Scene Viewer) and `public/models/{slug}.usdz`
   (iOS Safari AR Quick Look), then add each verified slug to
   `AVAILABLE_AR_MODEL_SLUGS` in `lib/ar/models.ts`.
3. Install a 3D/AR runtime (e.g. `@google/model-viewer`) and mount it inside
   the existing `data-testid="ar-tree-overlay"` container when
   `resolveARRenderMode(projection.species).mode === 'model-3d'`, keeping the
   SVG fallback for unavailable or unsupported species.
4. Drive model scale from `activeYear.scale` (0–1) and keep `stopCamera()`
   wired into the unmount effect.
5. Verify on physical Android Chrome and iOS Safari devices.

## Testing without a device

Vitest/jsdom has no camera or real canvas rasteriser. The tests stub
`navigator.mediaDevices`, canvas contexts, `Image`, `URL.createObjectURL`,
and `navigator.share` / `navigator.canShare` to cover camera permission paths,
cleanup on unmount, scrubber behaviour, canonical model resolution/fallback,
composited capture, Web Share, download fallback, cancellation, and errors.
