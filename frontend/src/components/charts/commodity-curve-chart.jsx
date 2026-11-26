import { useState } from "react"
import { axisTicks } from "@/components/charts/ticks"
import { fromDay, toDay } from "@/lib/forecast"
import { formatDate, formatNumber } from "@/lib/format"
import { useElementWidth } from "@/lib/use-element-width"
import { cn } from "@/lib/utils"

const DAY_MS = 24 * 60 * 60 * 1000
const HEIGHT = 320
const MARGIN = { top: 20, right: 24, bottom: 28, left: 48 }

const dayLabel = (day, options) => new Date(day * DAY_MS).toLocaleDateString("en-US", { ...options, timeZone: "UTC" })

// Dates along the bottom: every day, 2 days, week or 2 weeks for short
// spans; the 1st of every 1, 2, 3, 6 or 12 months for longer ones.
function dateTicks(start, end, maxTicks) {
  const span = end - start
  for (const step of [1, 2, 7, 14]) {
    if (span / step <= maxTicks) {
      const ticks = []
      for (let day = Math.ceil(start); day <= end; day += step) ticks.push({ day, label: dayLabel(day, { month: "short", day: "numeric" }) })
      return ticks
    }
  }
  const months = [1, 2, 3, 6, 12].find((count) => span / (count * 30.44) <= maxTicks) ?? 24
  const first = new Date(start * DAY_MS)
  const ticks = []
  for (let month = first.getUTCMonth() + 1; ; month += months) {
    const day = Date.UTC(first.getUTCFullYear(), month, 1) / DAY_MS // month 12 = next January
    if (day > end) break
    ticks.push({ day, label: dayLabel(day, { month: "short", year: "numeric" }) })
  }
  return ticks
}

// A short stroke used as a legend / tooltip key.
function LineKey({ dashed, muted }) {
  return (
    <svg width="18" height="8" aria-hidden="true" className="shrink-0">
      <line
        x1="1"
        y1="4"
        x2="17"
        y2="4"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={dashed ? "4 3" : undefined}
        className={muted ? "stroke-muted-foreground" : "stroke-primary"}
      />
    </svg>
  )
}

// The commodity curve: total piles installed so far (solid line) and where
// the total heads at the average, optimistic and pessimistic rates (dashed),
// up to the target.
//
//   days       [{ date: "2026-06-30", piles: 25, cumulative: 25 }, ...] oldest first
//   target     total piles to install, or null
//   forecasts  [{ key: "average" | "optimistic" | "pessimistic", label, perDay, finish: { day } | null }]
export function CommodityCurveChart({ days, target, forecasts }) {
  const [ref, width] = useElementWidth()
  const [hoverDay, setHoverDay] = useState(null)

  const points = days.map((item) => ({ day: toDay(item.date), total: item.cumulative, piles: item.piles }))
  const lastDay = points.at(-1).day
  const installed = points.at(-1).total
  const showForecast = target != null && target > installed
  const lines = showForecast ? forecasts.filter((item) => item.finish) : []
  const byKey = Object.fromEntries(lines.map((item) => [item.key, item]))

  // The x axis runs from the day before the first pile (0 installed) to the
  // latest forecast finish, plus a little room.
  const start = points[0].day - 1
  const lastFinish = Math.max(lastDay, ...lines.map((item) => item.finish.day))
  const end = lastFinish + Math.max(1, Math.round((lastFinish - start) * 0.03))
  const yTicks = axisTicks(Math.max(installed, target ?? 0))
  const yTop = yTicks.at(-1) || 1

  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 10)
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const x = (day) => MARGIN.left + ((day - start) / (end - start)) * plotWidth
  const y = (value) => MARGIN.top + plotHeight - (value / yTop) * plotHeight
  const xTicks = dateTicks(start, end, Math.max(2, Math.floor(plotWidth / 90)))

  const actualPath = [`M${x(start)},${y(0)}`, ...points.map((point) => `L${x(point.day)},${y(point.total)}`)].join(" ")
  const areaPath = `${actualPath} L${x(lastDay)},${y(0)} Z`
  const toFinish = (line) => `M${x(lastDay)},${y(installed)} L${x(line.finish.day)},${y(target)}`
  const band =
    byKey.optimistic && byKey.pessimistic
      ? `M${x(lastDay)},${y(installed)} L${x(byKey.optimistic.finish.day)},${y(target)} L${x(byKey.pessimistic.finish.day)},${y(target)} Z`
      : null

  // ---- Hover / keyboard readout ----
  // Over the installed part the crosshair snaps to the nearest day with piles;
  // over the forecast it moves a day at a time.
  function snap(day) {
    if (day <= lastDay) {
      return points.reduce((best, point) => (Math.abs(point.day - day) < Math.abs(best.day - day) ? point : best)).day
    }
    return Math.min(Math.round(day), lastFinish)
  }
  function handlePointerMove(event) {
    const box = event.currentTarget.getBoundingClientRect()
    const day = start + ((event.clientX - box.left - MARGIN.left) / plotWidth) * (end - start)
    setHoverDay(snap(Math.max(points[0].day, day)))
  }
  // Arrow keys step through the days with piles, then the finish dates.
  const stops = [...new Set([...points.map((point) => point.day), ...lines.map((line) => line.finish.day)])].sort((a, b) => a - b)
  function handleKeyDown(event) {
    const index = stops.indexOf(hoverDay)
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (move) {
      event.preventDefault()
      setHoverDay(stops[Math.min(Math.max(index === -1 ? stops.length - 1 : index + move, 0), stops.length - 1)])
    } else if (event.key === "Escape") {
      setHoverDay(null)
    }
  }

  const forecastAt = (line, day) =>
    day >= line.finish.day ? target : installed + ((target - installed) * (day - lastDay)) / (line.finish.day - lastDay)
  const readout =
    hoverDay == null
      ? null
      : hoverDay <= lastDay
        ? (() => {
            const point = points.find((item) => item.day === hoverDay)
            return [
              { key: "installed", value: formatNumber(point.total), label: "installed to date" },
              { key: "day", value: formatNumber(point.piles), label: point.piles === 1 ? "pile that day" : "piles that day", noKey: true },
            ]
          })()
        : lines.map((line) => ({
            key: line.key,
            value: formatNumber(Math.round(forecastAt(line, hoverDay))),
            label: line.label.toLowerCase(),
            dashed: true,
            muted: line.key !== "average",
          }))

  return (
    <div className="grid gap-3">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <LineKey />
          Installed
        </li>
        {byKey.average && (
          <li className="flex items-center gap-1.5">
            <LineKey dashed />
            {byKey.average.label}
          </li>
        )}
        {(byKey.optimistic || byKey.pessimistic) && (
          <li className="flex items-center gap-1.5">
            <LineKey dashed muted />
            {[byKey.optimistic?.label, byKey.pessimistic?.label].filter(Boolean).join(" / ")}
          </li>
        )}
        {target != null && (
          <li className="flex items-center gap-1.5">
            <LineKey muted />
            Target
          </li>
        )}
      </ul>

      <div
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label="Commodity curve. Use the left and right arrow keys to read the values."
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverDay(null)}
        onFocus={() => hoverDay == null && setHoverDay(lastDay)}
        onBlur={() => setHoverDay(null)}
        onKeyDown={handleKeyDown}
        className="relative rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        style={{ height: HEIGHT }}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} className="overflow-visible text-xs" aria-hidden="true">
            {/* Gridlines and their values */}
            {yTicks.map((tick) => (
              <g key={tick}>
                <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(tick)} y2={y(tick)} className="stroke-border" />
                <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground tabular-nums">
                  {formatNumber(tick)}
                </text>
              </g>
            ))}
            {xTicks.map((tick) => (
              <text key={tick.day} x={x(tick.day)} y={HEIGHT - 8} textAnchor="middle" className="fill-muted-foreground">
                {tick.label}
              </text>
            ))}

            {/* Target */}
            {target != null && (
              <g>
                <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(target)} y2={y(target)} className="stroke-muted-foreground" />
                <text x={MARGIN.left + 4} y={y(target) - 6} className="fill-muted-foreground">
                  Target {formatNumber(target)}
                </text>
              </g>
            )}

            {/* Forecasts: the optimistic-pessimistic range, then the average */}
            {band && <path d={band} className="fill-muted-foreground/10" />}
            {lines
              .filter((line) => line.key !== "average")
              .map((line) => (
                <path key={line.key} d={toFinish(line)} fill="none" strokeWidth="1.5" strokeDasharray="5 4" className="stroke-muted-foreground" />
              ))}
            {byKey.average && (
              <path d={toFinish(byKey.average)} fill="none" strokeWidth="2" strokeDasharray="6 4" strokeLinecap="round" className="stroke-primary" />
            )}

            {/* Installed so far */}
            <path d={areaPath} className="fill-primary/10" />
            <path d={actualPath} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="stroke-primary" />

            {/* Finish dots on the target line; only the average one is labelled */}
            {lines.map((line) => (
              <circle
                key={line.key}
                cx={x(line.finish.day)}
                cy={y(target)}
                r="4"
                strokeWidth="2"
                className={cn("stroke-card", line.key === "average" ? "fill-primary" : "fill-muted-foreground")}
              />
            ))}
            {byKey.average && (
              <text
                x={x(byKey.average.finish.day)}
                y={y(target) - 10}
                textAnchor={x(byKey.average.finish.day) > MARGIN.left + plotWidth - 70 ? "end" : "middle"}
                className="fill-foreground font-medium"
              >
                Finish {dayLabel(byKey.average.finish.day, { month: "short", day: "numeric" })}
              </text>
            )}

            {/* Today's total at the end of the solid line */}
            <circle cx={x(lastDay)} cy={y(installed)} r="4" strokeWidth="2" className="fill-primary stroke-card" />
            <text x={x(lastDay) - 8} y={y(installed) - 10} textAnchor="end" className="fill-foreground font-medium tabular-nums">
              {formatNumber(installed)} installed
            </text>

            {/* Crosshair */}
            {hoverDay != null && (
              <line x1={x(hoverDay)} x2={x(hoverDay)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} className="stroke-foreground/40" />
            )}
          </svg>
        )}

        {readout && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 w-max max-w-56 rounded-md bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
            style={{
              top: MARGIN.top,
              left: x(hoverDay),
              transform: x(hoverDay) > width / 2 ? "translateX(calc(-100% - 10px))" : "translateX(10px)",
            }}
          >
            <p className="mb-1 font-medium">{formatDate(fromDay(hoverDay))}</p>
            {readout.map((row) => (
              <p key={row.key} className="flex items-center gap-1.5">
                {!row.noKey && <LineKey dashed={row.dashed} muted={row.muted} />}
                <span className="font-semibold tabular-nums">{row.value}</span>
                <span className="text-muted-foreground">{row.label}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
