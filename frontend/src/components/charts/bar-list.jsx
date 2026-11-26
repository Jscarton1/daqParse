import { ChartTooltip } from "@/components/charts/chart-tooltip"

// Ranked horizontal bars, one per category, all in the accent color.
//
// items: [{ key, label, value, display, detail }]
//   value   - the number the bar length is based on
//   display - the formatted value printed at the end of the bar ("$4.2M", "50%")
//   detail  - extra line shown on hover, e.g. "12 bids"
// max: the value of a full-length bar (defaults to the largest value;
//      pass 1 for percentages so 100% is always full length).
export function BarList({ items, max, emptyText = "No data for this selection." }) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
  }

  const top = max ?? Math.max(0, ...items.map((item) => item.value))

  return (
    <ul className="grid gap-3">
      {items.map((item) => {
        const fraction = top > 0 ? Math.min(item.value / top, 1) : 0
        return (
          <li
            key={item.key}
            tabIndex={0}
            aria-label={[item.label, item.display, item.detail].filter(Boolean).join(", ")}
            className="group relative grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="truncate text-sm text-muted-foreground">{item.label}</span>
            <div className="relative flex h-5 items-center gap-2">
              {fraction > 0 && (
                <div
                  className="h-full rounded-r-[4px] bg-primary transition-opacity group-hover:opacity-80"
                  // Leave 4.5rem for the value printed after the bar.
                  style={{ width: `calc((100% - 4.5rem) * ${fraction})` }}
                />
              )}
              <span className="shrink-0 text-sm font-medium tabular-nums">{item.display}</span>
              <ChartTooltip value={item.display} label={item.label} detail={item.detail} className="left-0" />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
