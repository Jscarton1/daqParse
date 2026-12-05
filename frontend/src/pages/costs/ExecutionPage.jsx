import { useState } from "react"
import { Link } from "react-router"
import { FileBarChart, FileSpreadsheet, Plus, Printer, X } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { StatRow, StatTile } from "@/components/stat-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest, downloadFile } from "@/lib/api"
import { codeLabel, jobLabel, jobNumber, leafCodes, rangeQuery, reportPeriod } from "@/lib/costs/constants"
import { useJobScope } from "@/lib/costs/use-job-scope"
import { todayISO } from "@/lib/dates"
import { formatCurrency, formatDate, formatNumber, formatPercent } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { CostReportTable } from "./cost-report"
import { ErrorNote, FilterField, JobScopeBar, LinkButton, LoadingNote, Notice, PageHeader, PeriodPicker } from "./shared"

const inExecution = (job) => job.phase === "execution"

// The Execution page for one job: its cost report over a chosen period
// (budget vs period vs job-to-date vs forecast), fed by the foremen's daily
// reports and the manual claims entered here.
export default function ExecutionPage() {
  const scope = useJobScope()
  const [period, setPeriod] = useState(() => reportPeriod("month"))
  const [downloadError, setDownloadError] = useState(null)
  const [downloading, setDownloading] = useState(false)
  const { job } = scope

  // The cost report as an Excel workbook: the numbers are typed in, and
  // every total, G/L, %, factor and forecast is a live formula.
  async function handleDownload() {
    const query = rangeQuery(period)
    setDownloadError(null)
    setDownloading(true)
    try {
      await downloadFile(`/costs/jobs/${job.id}/cost-report-excel/${query ? `?${query}` : ""}`, `${jobNumber(job)} Cost Report${period.to ? ` ${period.to}` : ""}.xlsx`)
    } catch (problem) {
      setDownloadError(problem)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="grid gap-6">
      <div className="grid gap-6 print:hidden">
        <PageHeader
          eyebrow="Costs · Execution"
          title={job ? jobLabel(job) : "Execution"}
          description={job ? job.client : "Jobs under way and their cost reports."}
          actions={
            job?.phase === "execution" && (
              <>
                <Button variant="outline" onClick={handleDownload} disabled={downloading}>
                  <FileSpreadsheet />
                  {downloading ? "Preparing…" : "Download Excel"}
                </Button>
                <Button variant="outline" onClick={() => window.print()}>
                  <Printer />
                  Print / save as PDF
                </Button>
              </>
            )
          }
        />
        <JobScopeBar basePath="/costs/execution" eligible={inExecution} {...scope}>
          {job?.phase === "execution" && <PeriodPicker value={period} onChange={setPeriod} />}
        </JobScopeBar>
        <ErrorNote error={downloadError ?? scope.error} />
      </div>

      {scope.loading ? (
        <LoadingNote />
      ) : !job ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={FileBarChart}
              title={scope.jobId ? "Job not found" : "No job selected"}
              description="Choose a job above. Jobs appear here once they're moved to Execution on the Planning page."
            />
          </CardContent>
        </Card>
      ) : job.phase !== "execution" ? (
        <Notice action={<LinkButton to={`/costs/${job.phase}/${job.id}`}>Open {job.phase}</LinkButton>}>
          {jobNumber(job)} hasn't started yet: it's still in {job.phase}. Its cost report appears once it's moved to Execution.
        </Notice>
      ) : (
        <JobExecution key={job.id} job={job} period={period} />
      )}
    </div>
  )
}

function JobExecution({ job, period }) {
  const query = rangeQuery(period)
  const report = useApi(`/costs/jobs/${job.id}/cost-report/${query ? `?${query}` : ""}`)
  const codes = useApi(`/costs/cost-codes/?job=${job.id}`)
  const data = report.data
  const totals = data?.totals

  return (
    <>
      {totals && (
        <div className="print:hidden">
          <StatRow>
            <StatTile label="Budget" value={formatCurrency(totals.budget.cost, { compact: true })} detail={`${formatNumber(totals.budget.mh)} MH`} />
            <StatTile
              label="Spent in period"
              value={formatCurrency(totals.period.cost, { compact: true })}
              detail={`${formatNumber(totals.period.mh)} MH · G/L ${formatCurrency(totals.period.cost_gl, { compact: true })}`}
            />
            <StatTile
              label="Job to date"
              value={formatCurrency(totals.jtd.cost, { compact: true })}
              detail={`${formatPercent(totals.jtd.pct_complete)} complete · PF ${totals.jtd.pf?.toFixed(2) ?? "–"}`}
            />
            <StatTile
              label="Forecast final"
              value={formatCurrency(totals.forecast.final_cost, { compact: true })}
              detail={`G/L ${formatCurrency(totals.forecast.final_cost_gl, { compact: true })}`}
            />
          </StatRow>
        </div>
      )}

      <Card className="print:shadow-none print:ring-0">
        <CardContent>
          <ErrorNote error={report.error} />
          {!data ? (
            <LoadingNote>Building the cost report…</LoadingNote>
          ) : data.rows.length === 0 ? (
            <EmptyState
              icon={FileBarChart}
              title="No cost codes yet"
              description="Build the job's cost codes on the Planning page; the cost report is laid out by them."
            />
          ) : (
            <div className={report.loading ? "opacity-60 transition-opacity" : undefined}>
              <CostReportTable report={data} />
            </div>
          )}
        </CardContent>
      </Card>

      <ManualClaims job={job} codes={codes.data ?? []} onChanged={report.reload} />
    </>
  )
}

const EMPTY_CLAIM = { date: todayISO(), cost_code: "", quantity: "", cost: "", man_hours: "", note: "" }

// Quantities, costs or hours entered by hand (e.g. a material invoice).
function ManualClaims({ job, codes, onChanged }) {
  const claims = useApi(`/costs/manual-claims/?job=${job.id}`)
  const [form, setForm] = useState(EMPTY_CLAIM)
  const [error, setError] = useState(null)
  const items = leafCodes(codes)
  const codeById = new Map(codes.map((code) => [code.id, code]))

  async function handleAdd(event) {
    event.preventDefault()
    setError(null)
    try {
      await apiRequest("/costs/manual-claims/", {
        method: "POST",
        body: {
          ...form,
          job: job.id,
          cost_code: Number(form.cost_code),
          quantity: Number(form.quantity) || 0,
          cost: Number(form.cost) || 0,
          man_hours: Number(form.man_hours) || 0,
        },
      })
      setForm({ ...EMPTY_CLAIM, date: form.date })
      claims.reload()
      onChanged()
    } catch (problem) {
      setError(problem)
    }
  }

  async function handleDelete(claim) {
    if (!window.confirm("Remove this claim?")) return
    try {
      await apiRequest(`/costs/manual-claims/${claim.id}/`, { method: "DELETE" })
      claims.reload()
      onChanged()
    } catch (problem) {
      setError(problem)
    }
  }

  return (
    <Card className="print:hidden">
      <CardHeader>
        <CardTitle>Manual claims</CardTitle>
        <CardDescription>
          Quantities, costs or man-hours that don't come from daily reports, such as material invoices, subcontractor bills or a
          signed-off test. Daily reports are filed on the <Link to="/planning" className="text-primary hover:underline">Daily Planning</Link> page.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-3">
          <FilterField label="Date">
            <Input type="date" required className="w-36" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </FilterField>
          <FilterField label="Cost code" className="w-72">
            <Combobox
              aria-label="Cost code"
              options={items.map((code) => ({ value: String(code.id), label: codeLabel(code), description: `${code.cbs} · ${code.unit || "no UOM"}` }))}
              value={form.cost_code}
              onChange={(cost_code) => setForm({ ...form, cost_code })}
              placeholder="Choose a cost code"
              emptyText="No cost codes. Build them on the Planning page."
            />
          </FilterField>
          {[
            ["quantity", "Quantity"],
            ["cost", "Cost ($)"],
            ["man_hours", "Man-hours"],
          ].map(([key, label]) => (
            <FilterField key={key} label={label}>
              <Input type="number" step="any" className="w-28" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
            </FilterField>
          ))}
          <FilterField label="Note" className="min-w-48 flex-1">
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="What it's for" />
          </FilterField>
          <Button type="submit" disabled={!form.cost_code}>
            <Plus />
            Add claim
          </Button>
        </form>
        <ErrorNote error={error ?? claims.error} />

        {(claims.data ?? []).length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">No manual claims yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Cost code</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">MH</TableHead>
                <TableHead>Note</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {claims.data.map((claim) => {
                const code = codeById.get(claim.cost_code)
                return (
                  <TableRow key={claim.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(claim.date)}</TableCell>
                    <TableCell>{code ? codeLabel(code) : "–"}</TableCell>
                    <TableCell className="text-right tabular-nums">{claim.quantity ? `${formatNumber(claim.quantity, 2)} ${code?.unit ?? ""}` : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{claim.cost ? formatCurrency(claim.cost) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{claim.man_hours ? formatNumber(claim.man_hours, 1) : ""}</TableCell>
                    <TableCell className="text-xs">{claim.note}</TableCell>
                    <TableCell>
                      <Button variant="ghost" size="icon-xs" aria-label="Remove claim" onClick={() => handleDelete(claim)}>
                        <X />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
