import { useState } from "react"
import { axisTicks } from "@/components/charts/ticks"
import { useElementWidth } from "@/lib/use-element-width"

const HEIGHT = 340
const MARGIN = { top: 16, right: 28, bottom: 48, left: 76 }

// Points on two number axes, both starting at 0, e.g. jobs placed by their
// size (x) and their price per unit (y).
//
//   points   [{ key, x, y, label, title, rows: [[name, value], ...] }]
//            label  short text beside the point (e.g. the job number)
//            title / rows  what the hover box shows
//   xLabel, yLabel      axis titles
//   formatX, formatY    turn axis numbers into text
//
// Hover or tab to a point to read it; every value is in the table under the
// chart as well.
export function ScatterChart({ points, xLabel, yLabel, formatX, formatY }) {
  const [ref, width] = useElementWidth()
  const [active, setActive] = useState(null)

  const xTicks = axisTicks(Math.max(0, ...points.map((point) => point.x)))
  const yTicks = axisTicks(Math.max(0, ...points.map((point) => point.y)))
  const xTop = xTicks.at(-1) || 1
  const yTop = yTicks.at(-1) || 1
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 10)
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const x = (value) => MARGIN.left + (value / xTop) * plotWidth
  const y = (value) => MARGIN.top + plotHeight - (value / yTop) * plotHeight
  const showLabels = points.length <= 12 // past that, labels would pile up; hover instead
  const shown = points.find((point) => point.key === active)

  return (
    <div ref={ref} className="relative" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} className="overflow-visible text-xs" role="group" aria-label={`${yLabel} against ${xLabel}`}>
          {/* Gridlines with their values */}
          {yTicks.map((tick) => (
            <g key={`y${tick}`} aria-hidden="true">
              <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(tick)} y2={y(tick)} className="stroke-border" />
              <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground tabular-nums">
                {formatY(tick)}
              </text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <g key={`x${tick}`} aria-hidden="true">
              <line x1={x(tick)} x2={x(tick)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} className="stroke-border" />
              <text x={x(tick)} y={MARGIN.top + plotHeight + 16} textAnchor="middle" className="fill-muted-foreground tabular-nums">
                {formatX(tick)}
              </text>
            </g>
          ))}
          <text x={MARGIN.left + plotWidth / 2} y={HEIGHT - 6} textAnchor="middle" className="fill-muted-foreground" aria-hidden="true">
            {xLabel}
          </text>
          <text
            transform={`translate(14 ${MARGIN.top + plotHeight / 2}) rotate(-90)`}
            textAnchor="middle"
            className="fill-muted-foreground"
            aria-hidden="true"
          >
            {yLabel}
          </text>

          {/* The points: a 24 px invisible target around each 10 px dot */}
          {points.map((point) => (
            <g
              key={point.key}
              tabIndex={0}
              role="img"
              aria-label={[point.title, ...point.rows.map(([name, value]) => `${name} ${value}`)].join(", ")}
              onPointerEnter={() => setActive(point.key)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(point.key)}
              onBlur={() => setActive(null)}
              className="cursor-default outline-none"
            >
              <circle cx={x(point.x)} cy={y(point.y)} r="12" fill="transparent" />
              <circle
                cx={x(point.x)}
                cy={y(point.y)}
                r={active === point.key ? 6 : 5}
                strokeWidth="2"
                className={active === point.key ? "fill-primary stroke-foreground/30" : "fill-primary stroke-card"}
              />
              {showLabels && (
                <text x={x(point.x) + 9} y={y(point.y)} dy="0.32em" className="pointer-events-none fill-foreground font-medium">
                  {point.label}
                </text>
              )}
            </g>
          ))}
        </svg>
      )}

      {shown && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 w-max max-w-64 rounded-md bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
          style={{
            left: x(shown.x),
            top: y(shown.y),
            transform: `translate(${x(shown.x) > width / 2 ? "calc(-100% - 12px)" : "12px"}, -50%)`,
          }}
        >
          <p className="mb-1 font-medium">{shown.title}</p>
          {shown.rows.map(([name, value]) => (
            <p key={name}>
              <span className="font-semibold tabular-nums">{value}</span> <span className="text-muted-foreground">{name}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
