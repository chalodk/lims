export default function Loading() {
  return (
    <div className="flex min-h-screen w-full overflow-hidden bg-background">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-50 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-16 items-center gap-2 border-b border-sidebar-border px-4">
          <div className="h-8 w-8 shrink-0 animate-pulse rounded bg-muted" />
          <div className="h-4 w-24 animate-pulse rounded bg-muted" />
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-2 py-4">
          {Array.from({ length: 9 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3 rounded-lg px-3 py-2">
              <div className="h-5 w-5 shrink-0 animate-pulse rounded bg-muted" />
              <div className="h-4 w-full max-w-[7rem] animate-pulse rounded bg-muted" />
            </div>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-border bg-card/90 px-3 sm:px-6">
          <div className="h-4 w-40 animate-pulse rounded bg-muted" />
        </header>
        <main className="flex-1 p-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-32 animate-pulse rounded-lg border border-border bg-card" />
            ))}
          </div>
        </main>
      </div>
    </div>
  )
}
