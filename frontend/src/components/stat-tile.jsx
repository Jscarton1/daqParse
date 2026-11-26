import { cn } from "@/lib/utils"

// One headline number with a label above and an optional note below.
export function StatTile({ label, value, detail, className }) {
  return (
    <div className={cn("rounded-xl bg-card p-4 ring-1 ring-foreground/10", className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 font-heading text-2xl font-bold">{value}</p>
      {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
    </div>
  )
}

// A row of stat tiles: two across on phones, four on wide screens.
export function StatRow({ children }) {
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{children}</div>
}

// A thin progress bar for a share between 0 and 1, with the percentage beside it.
export function Meter({ value, label }) {
  const share = Math.min(Math.max(value ?? 0, 0), 1)
  return (
    <div className="flex items-center gap-2">
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        aria-label={label}
        className="h-2 w-20 shrink-0 overflow-hidden rounded-full bg-accent"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
      </div>
      <span className="text-xs tabular-nums">{value == null ? "–" : `${Math.round(value * 100)}%`}</span>
    </div>
  )
}
