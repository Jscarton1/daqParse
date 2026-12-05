import { useState } from "react"
import { useNavigate } from "react-router"
import { ArrowRight, CalendarRange } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { StatRow, StatTile } from "@/components/stat-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { apiRequest } from "@/lib/api"
import { jobLabel, phaseIndex } from "@/lib/costs/constants"
import { useJobScope } from "@/lib/costs/use-job-scope"
import { daysBetween } from "@/lib/dates"
import { formatCurrency, formatNumber } from "@/lib/format"
import { CostCodesEditor } from "./cost-codes-editor"
import { JobResources } from "./job-resources"
import { LaborComponents } from "./labor-components"
import { MergeCodesCard } from "./merge-codes-card"
import { ErrorNote, JobScopeBar, LinkButton, LoadingNote, Notice, PageHeader, SuccessNote } from "./shared"

const inPlanningOrLater = (job) => phaseIndex(job.phase) >= phaseIndex("planning")

// The Planning page for one won job: dates, the cost codes its budget (CB) and
// plan (CE) are tracked against, the labor codes' components (piles), and the
// crew and equipment assigned to it. Starting the job first offers to merge
// the cost codes the estimates have in common.
export default function PlanningPage() {
  const scope = useJobScope()
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const [version, setVersion] = useState(0) // bumps when the cost codes change
  const { job } = scope

  function handleMoved() {
    setStarting(false)
    scope.reloadJobs()
    navigate(`/costs/execution/${job.id}`)
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Costs · Planning"
        title={job ? jobLabel(job) : "Planning"}
        description={job ? job.client : "Won jobs being set up before work starts."}
        actions={
          job?.phase === "planning" &&
          !starting && (
            <Button onClick={() => setStarting(true)}>
              Start · move to execution
              <ArrowRight />
            </Button>
          )
        }
      />

      <JobScopeBar basePath="/costs/planning" eligible={inPlanningOrLater} {...scope} />
      <ErrorNote error={scope.error} />
      {starting && job?.phase === "planning" && (
        <MergeCodesCard key={`merge-${job.id}`} job={job} onMoved={handleMoved} onCancel={() => setStarting(false)} />
      )}

      {scope.loading ? (
        <LoadingNote />
      ) : !job ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={CalendarRange}
              title={scope.jobId ? "Job not found" : "No job selected"}
              description="Choose a job above. Jobs appear here once their bid is won on the Estimate page."
            />
          </CardContent>
        </Card>
      ) : job.phase === "estimate" ? (
        <Notice action={<LinkButton to={`/costs/estimate/${job.id}`}>Open estimate</LinkButton>}>
          Bid {job.number} is still an estimate. Mark it won on the Estimate page to start planning it.
        </Notice>
      ) : (
        <>
          {job.phase === "execution" && (
            <Notice action={<LinkButton to={`/costs/execution/${job.id}`}>Open execution</LinkButton>}>
              This job is under way. Changes here (cost codes, crew, equipment) apply to its daily reports and cost report.
            </Notice>
          )}

          <StatRow>
            <StatTile
              label="Contract value"
              value={formatCurrency(job.contract_value ?? job.totals.total_bid, { compact: true })}
              detail={job.contract_value != null ? formatCurrency(job.contract_value) : "All estimates' total bid"}
            />
            <StatTile label="Budget cost" value={formatCurrency(job.totals.total_cost, { compact: true })} detail={formatCurrency(job.totals.total_cost)} />
            <StatTile label="Budget man-hours" value={formatNumber(job.totals.budget_mh)} detail="Crew-days in the estimates" />
            <StatTile
              label="Duration"
              value={job.start_date && job.end_date ? `${formatNumber(daysBetween(job.start_date, job.end_date))} days` : "–"}
              detail="Start to finish"
            />
          </StatRow>

          <ScheduleCard key={job.id} job={job} onSaved={scope.reloadJobs} />
          <CostCodesEditor key={`codes-${job.id}`} job={job} onChanged={() => setVersion((v) => v + 1)} />
          <LaborComponents key={`components-${job.id}`} job={job} version={version} />
          <JobResources key={`resources-${job.id}`} job={job} />
        </>
      )}
    </div>
  )
}

function ScheduleCard({ job, onSaved }) {
  const [dates, setDates] = useState({ start_date: job.start_date ?? "", end_date: job.end_date ?? "" })
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError(null)
    try {
      await apiRequest(`/costs/jobs/${job.id}/`, {
        method: "PATCH",
        body: { start_date: dates.start_date || null, end_date: dates.end_date || null },
      })
      setSaved(true)
      onSaved()
    } catch (problem) {
      setError(problem)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Schedule</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-4">
          <Field className="w-44">
            <FieldLabel htmlFor="start-date">Start date</FieldLabel>
            <Input id="start-date" type="date" value={dates.start_date} onChange={(e) => { setDates({ ...dates, start_date: e.target.value }); setSaved(false) }} />
          </Field>
          <Field className="w-44">
            <FieldLabel htmlFor="end-date">Finish date</FieldLabel>
            <Input id="end-date" type="date" value={dates.end_date} onChange={(e) => { setDates({ ...dates, end_date: e.target.value }); setSaved(false) }} />
          </Field>
          <Button type="submit" variant="outline">
            Save dates
          </Button>
          <ErrorNote error={error} />
          <SuccessNote>{saved && "Saved."}</SuccessNote>
        </form>
      </CardContent>
    </Card>
  )
}
