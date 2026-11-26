import { useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { ChartLine, ChevronRight, Lightbulb } from "lucide-react"
import { CommodityCurveChart } from "@/components/charts/commodity-curve-chart"
import { EmptyState } from "@/components/empty-state"
import { StatRow, StatTile } from "@/components/stat-tile"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest } from "@/lib/api"
import { WORK_WEEKS, forecastFinish, fromDay, toDay } from "@/lib/forecast"
import { formatDate, formatNumber, plural } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { ErrorNote, LinkButton, LoadingNote, PageHeader } from "@/pages/costs/shared"
import { scopeQuery } from "./scope"
import { DaqScopeBar } from "./scope-bar"

// The commodity curve of one project: the running total of piles installed,
// and when the target will be reached at three production rates.
export default function CommodityCurvePage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const unitId = searchParams.get("unit") ?? ""
  const projectNumber = searchParams.get("project") ?? ""

  const options = useApi("/daq/options/")
  const units = options.data?.business_units ?? []
  const projects = options.data?.projects ?? []
  const project = projects.find((item) => item.number === projectNumber)
  const curve = useApi(projectNumber ? `/daq/projects/${encodeURIComponent(projectNumber)}/curve/` : null)

  function setScope({ unit, project: number }) {
    navigate(`/pile-insights/curves?${scopeQuery(unit, number)}`)
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="DAQ Pile Insights"
        title={project ? `${project.number}${project.name ? ` · ${project.name}` : ""} commodity curve` : "Commodity curve"}
        description="Piles installed on a project over time, and when it will reach its target at the average, an optimistic and a pessimistic production rate."
        actions={
          projectNumber && (
            <LinkButton to={`/pile-insights/insights?${scopeQuery(unitId, projectNumber)}`}>
              <Lightbulb />
              Timing insights
            </LinkButton>
          )
        }
      />

      <DaqScopeBar units={units} projects={projects} unitId={unitId} projectNumber={projectNumber} onChange={setScope} />

      <ErrorNote error={options.error ?? curve.error} />
      {!projectNumber ? (
        <Card>
          <CardContent>
            <EmptyState icon={ChartLine} title="Choose a project" description="The commodity curve is drawn for one project at a time." />
          </CardContent>
        </Card>
      ) : curve.loading && !curve.data ? (
        <LoadingNote />
      ) : (
        // The key gives each project a fresh form with its own saved settings.
        curve.data && <ProjectCurve key={projectNumber} data={curve.data} />
      )}
    </div>
  )
}

const toNumber = (text) => (text === "" || text == null ? null : Number(text))

function ProjectCurve({ data }) {
  const initial = {
    target_piles: data.settings.target_piles ?? "",
    optimistic_per_day: data.settings.optimistic_per_day ?? "",
    pessimistic_per_day: data.settings.pessimistic_per_day ?? "",
    work_days_per_week: data.settings.work_days_per_week,
  }
  const [form, setForm] = useState(initial)
  const [lastSaved, setLastSaved] = useState(initial)
  const [saveError, setSaveError] = useState(null)

  // Saves the inputs when one of them changes (on leaving a box, or picking a work week).
  async function save(next) {
    if (JSON.stringify(next) === JSON.stringify(lastSaved)) return
    setSaveError(null)
    try {
      const body = Object.fromEntries(Object.entries(next).map(([name, value]) => [name, toNumber(value)]))
      await apiRequest(`/daq/projects/${encodeURIComponent(data.project.number)}/curve/`, { method: "PATCH", body })
      setLastSaved(next)
    } catch (problem) {
      setSaveError(problem)
    }
  }

  const target = toNumber(form.target_piles)
  const workDays = Number(form.work_days_per_week)
  const lastDay = data.days.length ? toDay(data.days.at(-1).date) : null
  const remaining = target != null ? target - data.installed : null

  // The three forecasts, earliest finish first.
  const forecasts = [
    { key: "optimistic", label: "Optimistic", perDay: toNumber(form.optimistic_per_day) },
    { key: "average", label: "Average", perDay: data.average_per_day },
    { key: "pessimistic", label: "Pessimistic", perDay: toNumber(form.pessimistic_per_day) },
  ].map((item) => ({
    ...item,
    finish: remaining != null && lastDay != null ? forecastFinish(lastDay, remaining, item.perDay, workDays) : null,
  }))

  function finishText(item) {
    if (remaining == null) return { value: "–", detail: "Enter the target to forecast" }
    if (remaining <= 0) return { value: "Done", detail: "The target has been reached" }
    if (!(item.perDay > 0)) return { value: "–", detail: item.key === "average" ? "No piles yet" : "Enter piles per day below" }
    if (!item.finish) return { value: "10+ years", detail: `At ${formatNumber(item.perDay, 1)} a day` }
    return {
      value: formatDate(fromDay(item.finish.day)),
      detail: `${plural(item.finish.workDays, "work day")} at ${formatNumber(item.perDay, 1)} a day`,
    }
  }

  const fieldProps = (name) => ({
    id: `forecast-${name}`,
    type: "number",
    value: form[name],
    onChange: (event) => setForm((current) => ({ ...current, [name]: event.target.value })),
    // Read the box itself: it's always up to date, even if React hasn't
    // finished re-drawing after the last key press.
    onBlur: (event) => save({ ...form, [name]: event.target.value }),
  })

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Forecast</CardTitle>
          <CardDescription>Saved for this project as you go. Production is piles per work day.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Field>
              <FieldLabel htmlFor="forecast-target_piles">Target columns</FieldLabel>
              <Input {...fieldProps("target_piles")} min="1" step="1" placeholder="e.g. 450" />
              <FieldDescription>Total piles to install</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>Average so far</FieldLabel>
              <p className="flex h-8 items-center text-sm font-medium">
                {data.average_per_day ? `${formatNumber(data.average_per_day, 1)} a day` : "–"}
              </p>
              <FieldDescription>
                {plural(data.installed, "pile")} over {plural(data.production_days, "day")} worked
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="forecast-optimistic_per_day">Optimistic</FieldLabel>
              <Input {...fieldProps("optimistic_per_day")} min="0.1" step="0.5" placeholder="Piles a day" />
              <FieldDescription>Piles per work day</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="forecast-pessimistic_per_day">Pessimistic</FieldLabel>
              <Input {...fieldProps("pessimistic_per_day")} min="0.1" step="0.5" placeholder="Piles a day" />
              <FieldDescription>Piles per work day</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="forecast-work_days_per_week">Work days</FieldLabel>
              <NativeSelect
                id="forecast-work_days_per_week"
                value={form.work_days_per_week}
                onChange={(event) => {
                  const next = { ...form, work_days_per_week: Number(event.target.value) }
                  setForm(next)
                  save(next)
                }}
              >
                {WORK_WEEKS.map((week) => (
                  <option key={week.value} value={week.value}>
                    {week.label}
                  </option>
                ))}
              </NativeSelect>
              <FieldDescription>Days the forecast counts</FieldDescription>
            </Field>
          </div>
          <ErrorNote error={saveError} />
        </CardContent>
      </Card>

      <StatRow>
        <StatTile
          label="Installed"
          value={target != null ? `${formatNumber(data.installed)} of ${formatNumber(target)}` : formatNumber(data.installed)}
          detail={
            target == null
              ? "Enter the target to forecast"
              : remaining <= 0
                ? "The target has been reached"
                : `${Math.floor((data.installed / target) * 100)}% done · ${formatNumber(remaining)} to go`
          }
        />
        {forecasts.map((item) => {
          const text = finishText(item)
          return <StatTile key={item.key} label={`${item.label} finish`} value={text.value} detail={text.detail} />
        })}
      </StatRow>

      <Card>
        <CardHeader>
          <CardTitle>Piles installed</CardTitle>
          <CardDescription>
            Running total of finished piles by day.
            {lastDay != null && ` Forecasts start after the last day with piles, ${formatDate(fromDay(lastDay))}.`}
            {data.incomplete_piles > 0 && ` ${plural(data.incomplete_piles, "incomplete pile")} (drilled but never grouted) not counted.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {data.days.length === 0 ? (
            <EmptyState icon={ChartLine} title="No piles yet" description="Upload this project's DAQ files and its curve appears here." />
          ) : (
            <>
              <CommodityCurveChart
                days={data.days}
                target={target}
                forecasts={forecasts.map((item) => ({ ...item, label: item.key === "average" ? "Average forecast" : item.label }))}
              />
              <DailyTable days={data.days} />
            </>
          )}
        </CardContent>
      </Card>
    </>
  )
}

// The chart's numbers as a table, for reading exact values.
function DailyTable({ days }) {
  return (
    <details className="group">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
        Show the {plural(days.length, "day")} as a table
      </summary>
      <Table className="mt-2 max-w-md tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead className="text-right">Piles that day</TableHead>
            <TableHead className="text-right">Total installed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.map((day) => (
            <TableRow key={day.date}>
              <TableCell>{formatDate(day.date)}</TableCell>
              <TableCell className="text-right">{formatNumber(day.piles)}</TableCell>
              <TableCell className="text-right">{formatNumber(day.cumulative)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  )
}
