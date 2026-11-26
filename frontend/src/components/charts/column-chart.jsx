import { ChartTooltip } from "@/components/charts/chart-tooltip"
import { axisTicks } from "@/components/charts/ticks"

// Vertical columns over time (e.g. one per month), all in the accent color.
//
// items: [{ key, label, value, display, tooltipLabel, detail }]
//   label        - short text under the column ("Mar")
//   display      - formatted value ("$1.2M")
//   tooltipLabel - longer name shown on hover ("March 2026")
// formatTick: turns an axis number into text, e.g. 1000000 -> "$1M".
// Only the tallest and the latest columns get a value printed on them; the
// axis and the hover box cover the rest.
export function ColumnChart({ items, formatTick, height = 180 }) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No data for this selection.</p>
  }

  const ticks = axisTicks(Math.max(0, ...items.map((item) => item.value)))
  const top = ticks.at(-1) || 1
  const tallest = items.reduce((best, item) => (item.value > best.value ? item : best), items[0])
  const labelled = new Set([tallest.key, items.at(-1).key])

  return (
    <div>
      <div className="relative" style={{ height }}>
        {/* Gridlines with their values in the left margin. */}
        {ticks.map((tick) => (
          <div
            key={tick}
            className="absolute right-0 left-14 border-t border-border"
            style={{ bottom: `${(tick / top) * 100}%` }}
          >
            <span className="absolute top-0 right-full mr-2 -translate-y-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {formatTick(tick)}
            </span>
          </div>
        ))}

        <div className="absolute inset-y-0 right-0 left-14 flex items-end gap-0.5">
          {items.map((item) => {
            const share = (item.value / top) * 100
            return (
              <div
                key={item.key}
                tabIndex={0}
                aria-label={[item.tooltipLabel ?? item.label, item.display, item.detail].filter(Boolean).join(", ")}
                className="group relative flex h-full flex-1 items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {item.value > 0 && (
                  <div
                    className="w-full max-w-6 rounded-t-[4px] bg-primary transition-opacity group-hover:opacity-80"
                    style={{ height: `${share}%` }}
                  />
                )}
                {labelled.has(item.key) && item.value > 0 && (
                  <span
                    className="absolute text-xs font-medium whitespace-nowrap tabular-nums"
                    style={{ bottom: `calc(${share}% + 4px)` }}
                  >
                    {item.display}
                  </span>
                )}
                <ChartTooltip
                  value={item.display}
                  label={item.tooltipLabel ?? item.label}
                  detail={item.detail}
                  className="left-1/2 -translate-x-1/2"
                />
              </div>
            )
          })}
        </div>
      </div>

      <div className="mt-1.5 ml-14 flex gap-0.5">
        {items.map((item) => (
          <span key={item.key} className="flex-1 text-center text-xs text-muted-foreground">
            {item.label}
          </span>
        ))}
      </div>
    </div>
  )
}
