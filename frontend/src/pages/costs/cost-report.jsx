import { jobNumber } from "@/lib/costs/constants"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"

// Row colors by CBS level, like the Short Form Cost Report (group rows are
// tinted across; cost items only in their code cell).
const LEVEL_COLORS = ["#f4c9c4", "#c9e7e6", "#c8d7f1", "#ecebcf", "#e7dbf3", "#f3ecf7"]
const levelColor = (level) => LEVEL_COLORS[Math.min(level, LEVEL_COLORS.length - 1)]

const number = (value, digits = 0) =>
  value == null || Number.isNaN(value) ? "" : new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)

// Gains as plain numbers, losses in red parentheses: 3,195 / (3,195). Zero shows blank.
function GainLoss({ value }) {
  if (value == null || Math.abs(value) < 0.5) return null
  return value < 0 ? <span className="text-red-600">({number(-value)})</span> : <span>{number(value)}</span>
}

// CE − CB: planned over the budget in red, under it in parentheses. Zero shows blank.
function OverUnder({ value }) {
  if (value == null || Math.abs(value) < 0.5) return null
  return value > 0 ? <span className="text-red-600">{number(value)}</span> : <span>({number(-value)})</span>
}

const percent = (value) => (value == null ? "" : `${(value * 100).toFixed(1)}%`)
const factor = (value) => (value == null ? "" : value.toFixed(2))
const blankZero = (value, digits = 0) => (value ? number(value, digits) : "")

// The two header lines of every column, grouped like the printed report.
const GROUPS = [
  { title: "", columns: [["CBS Position Code", "Cost Item Description"], ["WBS", "UOM"]] },
  { title: "Qty/Budget", columns: [["CB Qty", "CB MHF"], ["CB MH", "$/UOM"], ["CB $", ""]] },
  { title: "CE · Plan", columns: [["CE Qty", "CE $/UOM"], ["CE $", "CE − CB"]] },
  { title: "Period", columns: [["Qty", "%Comp"], ["MH", "MHF"], ["MH G/L", "PF"], ["$", "CF"], ["$ G/L", "$/UOM"]] },
  { title: "Job-To-Date", columns: [["Qty", "%Comp"], ["MH", "MHF"], ["MH G/L", "PF"], ["$", "CF"], ["$ G/L", "$/UOM"]] },
  { title: "Forecast", columns: [["Rmng Qty", "Method"], ["Rmng MH", "Final MH"], ["Rmng $", "Final $"], ["Final $ G/L", ""]] },
]

function ProgressCells({ part, isGroup, line }) {
  if (line === 1) {
    return (
      <>
        <td>{isGroup ? "" : blankZero(part.qty, 2)}</td>
        <td>{blankZero(part.mh)}</td>
        <td><GainLoss value={part.mh_gl} /></td>
        <td>{blankZero(part.cost)}</td>
        <td><GainLoss value={part.cost_gl} /></td>
      </>
    )
  }
  const worked = part.mh || part.cost || part.qty
  return (
    <>
      <td>{worked ? percent(part.pct_complete) : ""}</td>
      <td>{isGroup ? "" : blankZero(part.mhf, 3)}</td>
      <td>{factor(part.pf)}</td>
      <td>{factor(part.cf)}</td>
      <td>{isGroup ? "" : number(part.unit_cost, 2)}</td>
    </>
  )
}

function ReportRows({ row, label, code }) {
  const isGroup = row.is_group
  const color = levelColor(row.level ?? 0)
  const rowStyle = isGroup ? { backgroundColor: color } : undefined
  const codeStyle = { backgroundColor: color }
  const planTint = isGroup ? undefined : "bg-[#e6f4e2]" // the CE columns of cost items
  return (
    <>
      <tr style={rowStyle} className="border-t border-black/15">
        <td style={codeStyle} className="text-left whitespace-nowrap" >
          <span style={{ paddingLeft: `${(row.level ?? 0) * 8}px` }}>{code ?? `${row.cbs}${isGroup ? "" : " (T)"}`}</span>
        </td>
        <td className="text-left whitespace-nowrap">{row.wbs}</td>
        <td>{isGroup ? "" : number(row.budget.qty, 2)}</td>
        <td>{blankZero(row.budget.mh)}</td>
        <td>{number(row.budget.cost)}</td>
        <td className={planTint}>{isGroup ? "" : number(row.plan?.qty, 2)}</td>
        <td className={planTint}>{number(row.plan?.cost)}</td>
        <ProgressCells part={row.period} isGroup={isGroup} line={1} />
        <ProgressCells part={row.jtd} isGroup={isGroup} line={1} />
        <td>{isGroup ? "" : number(row.forecast.rmng_qty, 2)}</td>
        <td>{blankZero(row.forecast.rmng_mh)}</td>
        <td>{number(row.forecast.rmng_cost)}</td>
        <td><GainLoss value={row.forecast.final_cost_gl} /></td>
      </tr>
      <tr style={rowStyle}>
        <td style={codeStyle} className="text-left">
          <span className="block max-w-56 truncate" style={{ paddingLeft: `${(row.level ?? 0) * 8}px` }} title={label ?? row.description}>
            {label ?? row.description}
          </span>
        </td>
        <td className="text-left whitespace-nowrap">{isGroup ? "" : row.unit}</td>
        <td>{isGroup ? "" : blankZero(row.budget.mhf, 3)}</td>
        <td>{isGroup ? "" : number(row.budget.unit_cost, 2)}</td>
        <td />
        <td className={planTint}>{isGroup ? "" : number(row.plan?.unit_cost, 2)}</td>
        <td className={planTint}>{row.plan && <OverUnder value={row.plan.cost - row.budget.cost} />}</td>
        <ProgressCells part={row.period} isGroup={isGroup} line={2} />
        <ProgressCells part={row.jtd} isGroup={isGroup} line={2} />
        <td>{isGroup ? "" : "CE"}</td>
        <td>{blankZero(row.forecast.final_mh)}</td>
        <td>{number(row.forecast.final_cost)}</td>
        <td />
      </tr>
    </>
  )
}

// The whole report. `report` is the JSON from /costs/jobs/<id>/cost-report/.
export function CostReportTable({ report }) {
  const periodEnd = report.date_to ?? report.last_report_date
  const month = periodEnd
    ? new Date(`${periodEnd}T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" })
    : "Job to date"
  const totalsRow = { ...report.totals, is_group: true, level: 0, cbs: "", wbs: "", unit: "" }

  return (
    <div className="cost-report-print grid gap-2">
      <div className="grid grid-cols-3 items-end gap-4">
        <p className="font-heading text-base font-bold">{month}</p>
        <p className="text-center font-heading text-base font-bold">
          {jobNumber(report.job)} - {report.job.name}
        </p>
        <p className="text-right font-heading text-base font-bold">Short Form Cost Report</p>
      </div>
      <p className="text-xs text-muted-foreground">
        Period: {report.date_from ? formatDate(report.date_from) : "job start"} – {report.date_to ? formatDate(report.date_to) : "today"} ·
        Last daily report: {formatDate(report.last_report_date)} · CB = estimate budget, CE = planned qty × planned $/UOM · % complete
        against CE qty, earned against CB · Forecast method CE (remaining CE qty at CE $/UOM)
      </p>

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/15 print:overflow-visible print:rounded-none">
        <table className="w-full border-collapse text-right text-[11px] tabular-nums print:text-[7px] [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:px-1.5 [&_th]:py-1">
          <thead className="bg-[#dcdcdc] text-black">
            <tr>
              {GROUPS.map((group) => (
                <th key={group.title || "id"} colSpan={group.columns.length} className="border-x border-black/20 text-center font-heading text-xs font-bold print:text-[8px]">
                  {group.title}
                </th>
              ))}
            </tr>
            {[0, 1].map((line) => (
              <tr key={line}>
                {GROUPS.flatMap((group) =>
                  group.columns.map(([first, second], index) => (
                    <th
                      key={`${group.title}-${index}`}
                      className={cn(
                        "font-semibold whitespace-nowrap",
                        group.title ? "text-right" : "text-left",
                        group.title === "Period" && "bg-[#f9d48c]",
                        group.title === "Job-To-Date" && "bg-[#f9d48c]",
                        group.title === "Qty/Budget" && "bg-[#a9d3ec]",
                        group.title === "CE · Plan" && "bg-[#c4e3bd]",
                        group.title === "Forecast" && "bg-[#9ad08f]"
                      )}
                    >
                      {line === 0 ? first : second}
                    </th>
                  ))
                )}
              </tr>
            ))}
          </thead>
          <tbody className="text-black">
            <ReportRows row={totalsRow} code="" label="Project Totals" />
            {report.rows.map((row) => (
              <ReportRows key={row.id} row={row} />
            ))}
          </tbody>
        </table>
      </div>

      {report.unbudgeted_equipment.length > 0 && (
        <div className="text-xs">
          <p className="font-medium">Equipment on daily reports that isn't in the estimate (included in the totals):</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {report.unbudgeted_equipment.map((item) => (
              <li key={item.name}>
                {item.name}: {item.period_days} day(s) in the period (${number(item.period_cost)}), {item.jtd_days} to date (${number(item.jtd_cost)})
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="hidden text-[8px] text-muted-foreground print:block">Report printed {new Date().toLocaleString("en-US")}</p>
    </div>
  )
}
