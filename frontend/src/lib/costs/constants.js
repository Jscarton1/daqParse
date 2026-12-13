// Shared lists and small helpers for the Costs, Daily Planning and Databases pages.

import { addDays, addMonths, startOfMonth, startOfYear, todayISO } from "@/lib/dates"

// The three phases a job moves through, in order.
export const PHASES = [
  { id: "estimate", label: "Estimate" },
  { id: "planning", label: "Planning" },
  { id: "execution", label: "Execution" },
]

export function phaseLabel(id) {
  return PHASES.find((phase) => phase.id === id)?.label ?? id
}

export function phaseIndex(id) {
  return PHASES.findIndex((phase) => phase.id === id)
}

export const BID_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
]

// How company equipment is priced in an estimate, and which rate it uses.
export const RATE_BASES = [
  { value: "day", label: "Day", rateKey: "daily_rate" },
  { value: "week", label: "Week", rateKey: "weekly_rate" },
  { value: "month", label: "Month", rateKey: "monthly_rate" },
]

// A job is known by its bid number ("B26.056") until the bid is won; then by
// its 5-6 digit job number ("24040"), which DAQ uploads use too.
export function jobNumber(job) {
  return job ? (job.job_number ?? job.number) : ""
}

// "24040 · Two Kings Phase II" (or "B26.056 · ..." while it's a bid)
export function jobLabel(job) {
  return job ? `${jobNumber(job)} · ${job.name}` : ""
}

// Jobs as options for a <Combobox>. The bid number stays searchable.
export function jobOptions(jobs) {
  return jobs.map((job) => ({
    value: job.id,
    label: jobLabel(job),
    description: [job.job_number && `Bid ${job.number}`, job.business_unit_name, phaseLabel(job.phase)]
      .filter(Boolean)
      .join(" · "),
  }))
}

// ---- Cost codes ----------------------------------------------------------

// "1.10.2" sorts after "1.9.5".
export function cbsKey(cbs) {
  return (cbs.match(/\d+/g) ?? ["0"]).map(Number)
}

export function compareCbs(a, b) {
  const x = cbsKey(a.cbs)
  const y = cbsKey(b.cbs)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1)
  }
  return 0
}

// Cost items are the codes with nothing under them; only they take time and quantities.
export function leafCodes(codes) {
  return codes.filter((code) => !codes.some((other) => other.cbs.startsWith(`${code.cbs}.`)))
}

export function codeLabel(code) {
  return `${code.wbs} · ${code.description}`
}

// ---- Date ranges -----------------------------------------------------------

export const REPORT_PERIODS = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "all", label: "Job to date" },
  { id: "custom", label: "Custom range" },
]

export function reportPeriod(id) {
  const today = todayISO()
  if (id === "7d") return { preset: id, from: addDays(today, -6), to: today }
  if (id === "30d") return { preset: id, from: addDays(today, -29), to: today }
  if (id === "month") return { preset: id, from: startOfMonth(today), to: today }
  return { preset: "all", from: null, to: null }
}

export const BID_PERIODS = [
  { id: "12m", label: "Last 12 months" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
]

export function bidPeriod(id) {
  const today = todayISO()
  if (id === "12m") return { from: `${addMonths(today.slice(0, 7), -11)}-01`, to: today }
  if (id === "year") return { from: startOfYear(today), to: today }
  return { from: null, to: null }
}

// "?from=2026-01-01&to=2026-11-22" (only the parts that are set)
export function rangeQuery({ from, to }) {
  const params = new URLSearchParams()
  if (from) params.set("from", from)
  if (to) params.set("to", to)
  return params.toString()
}
