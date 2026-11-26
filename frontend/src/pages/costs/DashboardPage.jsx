import { useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { LayoutDashboard } from "lucide-react"
import { BarList } from "@/components/charts/bar-list"
import { ColumnChart } from "@/components/charts/column-chart"
import { EmptyState } from "@/components/empty-state"
import { Meter, StatRow, StatTile } from "@/components/stat-tile"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { BID_PERIODS, PHASES, bidPeriod, jobNumber, phaseLabel, rangeQuery, reportPeriod } from "@/lib/costs/constants"
import { formatCurrency, formatDate, formatMonth, formatPercent } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, FilterField, LoadingNote, PageHeader, PeriodPicker, StatusBadge } from "./shared"
import { UnitPriceComparison } from "./unit-price-comparison"

// The company-wide (or business-unit) overview of one phase. The Estimate,
// Planning and Execution pages are for single jobs; this is the summary.
export default function DashboardPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const phase = searchParams.get("phase") ?? "estimate"
  const unitId = searchParams.get("unit") ?? ""
  const [bidRange, setBidRange] = useState("12m")
  const [period, setPeriod] = useState(() => reportPeriod("30d"))
  const units = useApi("/costs/business-units/")

  const setParams = (changes) => {
    const params = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) value ? params.set(key, value) : params.delete(key)
    navigate(`/costs/dashboard?${params}`)
  }

  const range = phase === "estimate" ? bidPeriod(bidRange) : phase === "execution" ? period : {}
  const query = new URLSearchParams(rangeQuery(range))
  query.set("phase", phase)
  if (unitId) query.set("business_unit", unitId)
  const dashboard = useApi(`/costs/dashboard/?${query}`)
  const data = dashboard.data?.phase === phase ? dashboard.data : null
  const unitName = (units.data ?? []).find((unit) => String(unit.id) === unitId)?.name

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Costs · Dashboard"
        title={`${unitName ?? "Company"} ${phaseLabel(phase).toLowerCase()} overview`}
        description="Pick a phase and a business unit. Open a job from the list for its own Estimate, Planning or Execution page."
      />

      <div className="flex flex-wrap items-end gap-3">
        <FilterField label="Phase">
          <div role="radiogroup" aria-label="Phase" className="flex h-8 rounded-lg bg-muted p-0.5">
            {PHASES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={phase === item.id}
                onClick={() => setParams({ phase: item.id })}
                className={cn(
                  "rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  phase === item.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </FilterField>
        <FilterField label="Business unit" className="w-52">
          <Combobox
            aria-label="Business unit"
            options={(units.data ?? []).map((unit) => ({ value: String(unit.id), label: unit.name }))}
            allLabel="Whole company"
            value={unitId}
            onChange={(unit) => setParams({ unit })}
          />
        </FilterField>
        {phase === "estimate" && (
          <FilterField label="Bid date">
            <NativeSelect aria-label="Bid date" className="w-40" value={bidRange} onChange={(e) => setBidRange(e.target.value)}>
              {BID_PERIODS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </FilterField>
        )}
        {phase === "execution" && <PeriodPicker value={period} onChange={setPeriod} />}
      </div>

      <ErrorNote error={dashboard.error} />
      {!data ? (
        <LoadingNote />
      ) : (
        <div className={dashboard.loading ? "grid gap-6 opacity-60 transition-opacity" : "grid gap-6"}>
          {phase === "estimate" && <EstimateOverview data={data} query={query.toString()} />}
          {phase === "planning" && <PlanningOverview data={data} />}
          {phase === "execution" && <ExecutionOverview data={data} />}
        </div>
      )}
    </div>
  )
}

function JobLink({ job, phase }) {
  return (
    <>
      <Link to={`/costs/${phase}/${job.id}`} className="font-medium text-primary hover:underline">
        {jobNumber(job)}
      </Link>
      <span className="block text-xs text-muted-foreground">{job.name}</span>
    </>
  )
}

function NoJobs({ text }) {
  return <EmptyState icon={LayoutDashboard} title="Nothing here yet" description={text} />
}

function EstimateOverview({ data, query }) {
  const { summary } = data
  return (
    <>
      <StatRow>
        <StatTile label="Win rate" value={formatPercent(summary.win_rate)} detail={`${summary.won} won of ${summary.won + summary.lost} decided`} />
        <StatTile label="Bids" value={summary.bids} detail={`${summary.pending} still pending`} />
        <StatTile label="Bid volume" value={formatCurrency(summary.volume, { compact: true })} detail="All bids in the period" />
        <StatTile label="Open pipeline" value={formatCurrency(summary.pipeline, { compact: true })} detail="Pending bids" />
      </StatRow>

      <Card>
        <CardHeader>
          <CardTitle>Bid volume by month</CardTitle>
          <CardDescription>Total bid of the jobs bid each month.</CardDescription>
        </CardHeader>
        <CardContent>
          <ColumnChart
            items={data.by_month.map((month) => ({
              key: month.month,
              label: formatMonth(month.month),
              tooltipLabel: formatMonth(month.month, { long: true }),
              value: month.volume,
              display: formatCurrency(month.volume, { compact: true }),
              detail: `${month.bids} ${month.bids === 1 ? "bid" : "bids"}`,
            }))}
            formatTick={(tick) => formatCurrency(tick, { compact: true })}
          />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Bid volume by technique</CardTitle>
            <CardDescription>From each job's estimates, largest first.</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              items={[...data.by_technique]
                .sort((a, b) => b.volume - a.volume)
                .map((row) => ({
                  key: row.technique,
                  label: row.label,
                  value: row.volume,
                  display: formatCurrency(row.volume, { compact: true }),
                  detail: `${row.bids} ${row.bids === 1 ? "job" : "jobs"}`,
                }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Win rate by technique</CardTitle>
            <CardDescription>Jobs won out of jobs decided that included the technique.</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              max={1}
              items={[...data.by_technique]
                .sort((a, b) => (b.win_rate ?? -1) - (a.win_rate ?? -1))
                .map((row) => ({
                  key: row.technique,
                  label: row.label,
                  value: row.win_rate ?? 0,
                  display: formatPercent(row.win_rate),
                  detail: row.decided ? `${row.won} won of ${row.decided} decided` : "None decided yet",
                }))}
            />
          </CardContent>
        </Card>
      </div>

      <UnitPriceComparison query={query} />

      <Card>
        <CardHeader>
          <CardTitle>Bids</CardTitle>
        </CardHeader>
        <CardContent>
          {data.jobs.length === 0 ? (
            <NoJobs text="No jobs bid in this period. Create one on the Estimate page." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Business unit</TableHead>
                  <TableHead>Techniques</TableHead>
                  <TableHead>Bid date</TableHead>
                  <TableHead className="text-right">Total bid</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Phase</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...data.jobs]
                  .sort((a, b) => (b.bid_date ?? "").localeCompare(a.bid_date ?? ""))
                  .map((job) => (
                    <TableRow key={job.id}>
                      <TableCell>
                        <JobLink job={job} phase="estimate" />
                      </TableCell>
                      <TableCell>{job.business_unit}</TableCell>
                      <TableCell className="text-xs">{job.techniques.join(", ") || "–"}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(job.bid_date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCurrency(job.total_bid)}</TableCell>
                      <TableCell>
                        <StatusBadge status={job.status} />
                      </TableCell>
                      <TableCell>{phaseLabel(job.phase)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function PlanningOverview({ data }) {
  const { summary } = data
  return (
    <>
      <StatRow>
        <StatTile label="Jobs in planning" value={summary.jobs} />
        <StatTile label="Contract value" value={formatCurrency(summary.contract_value, { compact: true })} />
        <StatTile label="Starting within 30 days" value={summary.starting_soon} />
        <StatTile label="People assigned" value={summary.employees} detail="Across these jobs" />
      </StatRow>
      <Card>
        <CardHeader>
          <CardTitle>Jobs in planning</CardTitle>
        </CardHeader>
        <CardContent>
          {data.jobs.length === 0 ? (
            <NoJobs text="No jobs in planning. Win a bid on the Estimate page to move it here." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Business unit</TableHead>
                  <TableHead>Start</TableHead>
                  <TableHead>Finish</TableHead>
                  <TableHead className="text-right">Cost codes</TableHead>
                  <TableHead className="text-right">Crew</TableHead>
                  <TableHead className="text-right">Equipment</TableHead>
                  <TableHead className="text-right">Contract value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.jobs.map((job) => (
                  <TableRow key={job.id}>
                    <TableCell>
                      <JobLink job={job} phase="planning" />
                    </TableCell>
                    <TableCell>{job.business_unit}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(job.start_date)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(job.end_date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{job.cost_code_count}</TableCell>
                    <TableCell className="text-right tabular-nums">{job.employee_count}</TableCell>
                    <TableCell className="text-right tabular-nums">{job.equipment_count}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(job.contract_value)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function ExecutionOverview({ data }) {
  const { summary } = data
  return (
    <>
      <StatRow>
        <StatTile label="Jobs under way" value={summary.jobs} detail={`Budget ${formatCurrency(summary.budget_cost, { compact: true })}`} />
        <StatTile label="Spent in period" value={formatCurrency(summary.period_cost, { compact: true })} detail={`Gain / loss ${formatCurrency(summary.period_gl, { compact: true })}`} />
        <StatTile label="Spent to date" value={formatCurrency(summary.jtd_cost, { compact: true })} />
        <StatTile label="Forecast gain / loss" value={formatCurrency(summary.final_gl, { compact: true })} detail="Budget minus forecast final cost" />
      </StatRow>
      <Card>
        <CardHeader>
          <CardTitle>Jobs under way</CardTitle>
          <CardDescription>Period figures use the chosen dates; % complete and forecast are to the end of them.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.jobs.length === 0 ? (
            <NoJobs text="No jobs in execution. Move a planned job to Execution to see it here." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Business unit</TableHead>
                  <TableHead>% complete</TableHead>
                  <TableHead className="text-right">Period $</TableHead>
                  <TableHead className="text-right">Period G/L</TableHead>
                  <TableHead className="text-right">Job to date $</TableHead>
                  <TableHead className="text-right">Forecast final $</TableHead>
                  <TableHead className="text-right">Forecast G/L</TableHead>
                  <TableHead>Last report</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.jobs.map((job) => (
                  <TableRow key={job.id}>
                    <TableCell>
                      <JobLink job={job} phase="execution" />
                    </TableCell>
                    <TableCell>{job.business_unit}</TableCell>
                    <TableCell>
                      <Meter value={job.pct_complete} label={`${jobNumber(job)} percent complete`} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(job.period_cost)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", job.period_gl < 0 && "text-red-600")}>{formatCurrency(job.period_gl)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(job.jtd_cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(job.final_cost)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", job.final_gl < 0 && "text-red-600")}>{formatCurrency(job.final_gl)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(job.last_report_date)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}
