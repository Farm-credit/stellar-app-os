export default function PlantingEventsLoading() {
  return (
    <main
      className="mx-auto max-w-6xl space-y-6 px-4 py-10"
      role="status"
      aria-label="Loading planting events"
    >
      <div className="space-y-2">
        <div className="h-4 w-28 animate-pulse rounded bg-muted" />
        <div className="h-9 w-64 animate-pulse rounded bg-muted" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_2fr]">
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-32 animate-pulse rounded-xl border bg-muted" />
          ))}
        </div>
        <div className="h-[28rem] animate-pulse rounded-xl border bg-muted" />
      </div>
      <span className="sr-only">Loading planting events…</span>
    </main>
  );
}
