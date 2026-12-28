export default function StewardUploadLoading() {
  return (
    <main
      className="mx-auto flex min-h-screen w-full max-w-lg flex-col gap-6 px-4 py-8"
      role="status"
      aria-label="Loading quick planting upload"
    >
      <div className="space-y-2">
        <div className="h-7 w-56 animate-pulse rounded bg-muted" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div className="h-56 w-full animate-pulse rounded-2xl border bg-muted" />
      <div className="space-y-4">
        <div className="h-12 w-full animate-pulse rounded-xl bg-muted" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-12 animate-pulse rounded-xl bg-muted" />
          <div className="h-12 animate-pulse rounded-xl bg-muted" />
        </div>
        <div className="h-12 w-full animate-pulse rounded-xl bg-muted" />
      </div>
    </main>
  );
}
