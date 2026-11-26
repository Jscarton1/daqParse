import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { CalendarDays, Save, Trash2, Users, Wrench, X } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { apiRequest } from "@/lib/api"
import { codeLabel, jobOptions, leafCodes } from "@/lib/costs/constants"
import { todayISO } from "@/lib/dates"
import { formatDate, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { ErrorNote, FilterField, LoadingNote, PageHeader, SuccessNote } from "@/pages/costs/shared"

// The foreman's daily report. Pick the job and the day; the hours grid has a
// row per employee and a column per cost code (WBS) their time is coded to.
// Only the people, equipment and cost codes assigned to the job can be used.
// Saved reports feed the job's cost report under Costs → Execution.
export default function DailyPlanningPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const unitId = searchParams.get("unit") ?? ""
  const jobId = searchParams.get("job") ?? ""
  const date = searchParams.get("date") ?? todayISO()
  const units = useApi("/costs/business-units/")
  const jobs = useApi("/costs/jobs/?phase=execution")

  const setParams = (changes) => {
    const params = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    setSearchParams(params)
  }

  const allJobs = jobs.data ?? []
  const choices = allJobs.filter((job) => !unitId || String(job.business_unit) === unitId)
  const job = choices.find((item) => String(item.id) === jobId) ?? null

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Daily Planning"
        title="Daily report"
        description="Hours by employee and cost code, equipment on site, quantities claimed and notes for the day."
      />

      <div className="flex flex-wrap items-end gap-3">
        <FilterField label="Business unit" className="w-52">
          <Combobox
            aria-label="Business unit"
            options={(units.data ?? []).map((unit) => ({ value: String(unit.id), label: unit.name }))}
            allLabel="All business units"
            value={unitId}
            onChange={(unit) => {
              const keep = job && (!unit || String(job.business_unit) === unit)
              setParams({ unit, job: keep ? jobId : "" })
            }}
          />
        </FilterField>
        <FilterField label="Job" className="w-full max-w-96 sm:w-96">
          <Combobox
            aria-label="Job"
            options={jobOptions(choices)}
            value={job?.id ?? ""}
            placeholder="Choose a job"
            emptyText={unitId ? "No jobs under way in this business unit." : "No jobs under way."}
            onChange={(id) => setParams({ job: id })}
          />
        </FilterField>
        <FilterField label="Date">
          <Input type="date" aria-label="Date" className="w-40" max={todayISO()} value={date} onChange={(e) => setParams({ date: e.target.value })} />
        </FilterField>
      </div>

      <ErrorNote error={jobs.error ?? units.error} />
      {!jobs.data ? (
        <LoadingNote />
      ) : !job ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={CalendarDays}
              title={allJobs.length ? "Choose a job" : "No jobs under way"}
              description={
                allJobs.length
                  ? "Pick the job and the day above to fill in or open its report."
                  : "Daily reports are for jobs in Execution. Move a job there from Costs → Planning."
              }
            />
          </CardContent>
        </Card>
      ) : (
        <JobDay key={job.id} job={job} date={date} onOpenDate={(day) => setParams({ date: day })} />
      )}
    </div>
  )
}

// Loads everything the job's reports need, then shows the editor for the day.
function JobDay({ job, date, onOpenDate }) {
  const employees = useApi(`/costs/employees/?job=${job.id}&active=true`)
  const equipment = useApi(`/costs/equipment/?job=${job.id}&active=true`)
  const codes = useApi(`/costs/cost-codes/?job=${job.id}`)
  const reports = useApi(`/costs/daily-reports/?job=${job.id}`)
  // Kept here (not in the editor) so it survives the editor reloading after a save.
  const [saved, setSaved] = useState(null) // { date, text }

  if (!employees.data || !equipment.data || !codes.data || !reports.data) {
    return (
      <>
        <ErrorNote error={employees.error ?? equipment.error ?? codes.error ?? reports.error} />
        <LoadingNote />
      </>
    )
  }

  const existing = reports.data.find((report) => report.date === date) ?? null
  // A new day starts from the most recent earlier report's crew, codes and equipment.
  const previous = existing ? null : reports.data.filter((report) => report.date < date).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null

  return (
    <>
      <ReportEditor
        key={`${date}-${existing?.id ?? "new"}-${existing?.updated_at ?? ""}`}
        job={job}
        date={date}
        existing={existing}
        previous={previous}
        employees={employees.data}
        equipment={equipment.data}
        codes={leafCodes(codes.data)}
        message={saved?.date === date ? saved.text : null}
        onMessage={(text) => setSaved(text ? { date, text } : null)}
        onSaved={reports.reload}
      />
      <RecentReports reports={reports.data} employees={employees.data} currentDate={date} onOpen={onOpenDate} />
    </>
  )
}

const cellKey = (employeeId, codeId) => `${employeeId}:${codeId}`

function startingState(existing, previous) {
  const source = existing ?? previous
  if (!source) return { rows: [], columns: [], hours: {}, quantities: {}, equipment: [], foreman: "", notes: "" }
  const rows = [...new Set(source.hours.map((cell) => cell.employee))]
  const columns = [...new Set([...source.hours.map((cell) => cell.cost_code), ...source.quantities.map((row) => row.cost_code)])]
  return {
    rows,
    columns,
    // A copied day keeps who and what, but not the hours or quantities.
    hours: existing ? Object.fromEntries(existing.hours.map((cell) => [cellKey(cell.employee, cell.cost_code), String(cell.hours)])) : {},
    quantities: existing ? Object.fromEntries(existing.quantities.map((row) => [row.cost_code, String(row.quantity)])) : {},
    equipment: [...source.equipment],
    foreman: source.foreman,
    notes: existing ? existing.notes : "",
  }
}

function ReportEditor({ job, date, existing, previous, employees, equipment, codes, message, onMessage, onSaved }) {
  const [form, setForm] = useState(() => startingState(existing, previous))
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (changes) => {
    setForm((current) => ({ ...current, ...changes }))
    if (message) onMessage(null)
  }

  const employeeById = new Map(employees.map((person) => [person.id, person]))
  const codeById = new Map(codes.map((code) => [code.id, code]))
  const equipmentById = new Map(equipment.map((item) => [item.id, item]))
  const hoursOf = (employeeId, codeId) => Number(form.hours[cellKey(employeeId, codeId)]) || 0
  const rowTotal = (employeeId) => form.columns.reduce((sum, codeId) => sum + hoursOf(employeeId, codeId), 0)
  const columnTotal = (codeId) => form.rows.reduce((sum, employeeId) => sum + hoursOf(employeeId, codeId), 0)
  const grandTotal = form.rows.reduce((sum, employeeId) => sum + rowTotal(employeeId), 0)

  const removeRow = (employeeId) => set({ rows: form.rows.filter((id) => id !== employeeId) })
  const removeColumn = (codeId) => set({ columns: form.columns.filter((id) => id !== codeId) })

  async function handleSave() {
    setSaving(true)
    setError(null)
    const hours = []
    for (const employee of form.rows) {
      for (const cost_code of form.columns) {
        const value = hoursOf(employee, cost_code)
        if (value > 0) hours.push({ employee, cost_code, hours: value })
      }
    }
    const quantities = form.columns
      .map((cost_code) => ({ cost_code, quantity: Number(form.quantities[cost_code]) || 0 }))
      .filter((row) => row.quantity !== 0)
    const body = { job: job.id, date, foreman: form.foreman, notes: form.notes, hours, quantities, equipment: form.equipment }

    try {
      await apiRequest(existing ? `/costs/daily-reports/${existing.id}/` : "/costs/daily-reports/", { method: existing ? "PUT" : "POST", body })
      onMessage(`Saved the report for ${formatDate(date)}.`)
      onSaved()
    } catch (problem) {
      setError(problem)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete the report for ${formatDate(date)}? Its hours and quantities leave the cost report.`)) return
    try {
      await apiRequest(`/costs/daily-reports/${existing.id}/`, { method: "DELETE" })
      onSaved()
    } catch (problem) {
      setError(problem)
    }
  }

  const missingSetup = [
    !employees.length && "no employees are assigned to this job",
    !codes.length && "the job has no cost codes",
  ].filter(Boolean)

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {existing ? "Report" : "New report"} for {formatDate(date)}
        </CardTitle>
        <CardDescription>
          {existing
            ? "This day already has a report; changes replace it."
            : previous
              ? `Crew, cost codes and equipment are copied from ${formatDate(previous.date)}. Enter today's hours.`
              : "Add the crew and the cost codes they worked on, then enter the hours."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        {missingSetup.length > 0 && (
          <p className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
            Before filing reports: {missingSetup.join(" and ")}. Set this up on{" "}
            <Link to={`/costs/planning/${job.id}`} className="font-medium underline">
              Costs → Planning
            </Link>
            .
          </p>
        )}

        <div className="grid gap-1.5 sm:w-72">
          <label htmlFor="foreman" className="text-xs font-medium text-muted-foreground">
            Foreman
          </label>
          <Input id="foreman" value={form.foreman} onChange={(e) => set({ foreman: e.target.value })} />
        </div>

        {/* Hours grid */}
        <section className="grid gap-3">
          <h3 className="font-heading text-sm font-bold">Hours</h3>
          <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-muted/60 text-xs">
                <tr>
                  <th className="sticky left-0 z-10 min-w-48 bg-muted px-3 py-2 text-left font-medium">Employee</th>
                  {form.columns.map((codeId) => {
                    const code = codeById.get(codeId)
                    return (
                      <th key={codeId} className="min-w-32 border-l border-border px-2 py-2 text-left align-top font-medium">
                        <div className="flex items-start gap-1">
                          <div className="min-w-0 flex-1">
                            <span className="block font-semibold">{code?.wbs ?? "?"}</span>
                            <span className="block max-w-40 truncate font-normal text-muted-foreground" title={code?.description}>
                              {code?.description ?? "Removed cost code"}
                            </span>
                          </div>
                          <Button variant="ghost" size="icon-xs" aria-label={`Remove column ${code?.wbs}`} onClick={() => removeColumn(codeId)}>
                            <X />
                          </Button>
                        </div>
                      </th>
                    )
                  })}
                  <th className="min-w-56 border-l border-border px-2 py-2 text-left font-medium">
                    <Combobox
                      aria-label="Add a cost code column"
                      options={codes
                        .filter((code) => !form.columns.includes(code.id))
                        .map((code) => ({ value: String(code.id), label: codeLabel(code), description: `${code.cbs} · ${code.unit || "no UOM"}` }))}
                      value=""
                      placeholder="+ Cost code column"
                      emptyText={codes.length ? "All cost codes are already columns." : "This job has no cost codes yet."}
                      onChange={(id) => set({ columns: [...form.columns, Number(id)] })}
                    />
                  </th>
                  <th className="border-l border-border px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {form.rows.length === 0 && (
                  <tr>
                    <td colSpan={form.columns.length + 3} className="px-3 py-6 text-center text-sm text-muted-foreground">
                      No one on the grid yet. Add employees below.
                    </td>
                  </tr>
                )}
                {form.rows.map((employeeId) => {
                  const person = employeeById.get(employeeId)
                  return (
                    <tr key={employeeId} className="border-t border-border">
                      <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                        <div className="flex items-center gap-1">
                          <div className="min-w-0 flex-1">
                            <span className="block truncate">{person?.name ?? "No longer on this job"}</span>
                            <span className="block truncate text-xs text-muted-foreground">{person?.craft}</span>
                          </div>
                          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${person?.name ?? "row"}`} onClick={() => removeRow(employeeId)}>
                            <X />
                          </Button>
                        </div>
                      </td>
                      {form.columns.map((codeId) => (
                        <td key={codeId} className="border-l border-border px-2 py-1.5">
                          <Input
                            type="number"
                            min="0"
                            max="24"
                            step="0.25"
                            aria-label={`${person?.name} hours on ${codeById.get(codeId)?.wbs}`}
                            value={form.hours[cellKey(employeeId, codeId)] ?? ""}
                            onChange={(e) => set({ hours: { ...form.hours, [cellKey(employeeId, codeId)]: e.target.value } })}
                            className="h-7 w-20 text-right tabular-nums"
                          />
                        </td>
                      ))}
                      <td className="border-l border-border" />
                      <td className="border-l border-border px-3 text-right font-medium tabular-nums">{formatNumber(rowTotal(employeeId), 2)}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="border-t-2 border-border bg-muted/40 text-xs">
                <tr>
                  <td className="sticky left-0 z-10 bg-muted px-3 py-2 font-medium">Total hours</td>
                  {form.columns.map((codeId) => (
                    <td key={codeId} className="border-l border-border px-2 py-2 text-right font-medium tabular-nums">
                      {formatNumber(columnTotal(codeId), 2)}
                    </td>
                  ))}
                  <td className="border-l border-border" />
                  <td className="border-l border-border px-3 text-right font-semibold tabular-nums">{formatNumber(grandTotal, 2)}</td>
                </tr>
                <tr className="border-t border-border">
                  <td className="sticky left-0 z-10 bg-muted px-3 py-2 font-medium">Quantity claimed</td>
                  {form.columns.map((codeId) => (
                    <td key={codeId} className="border-l border-border px-2 py-1.5">
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step="any"
                          aria-label={`Quantity on ${codeById.get(codeId)?.wbs}`}
                          value={form.quantities[codeId] ?? ""}
                          onChange={(e) => set({ quantities: { ...form.quantities, [codeId]: e.target.value } })}
                          className="h-7 w-20 text-right tabular-nums"
                        />
                        <span className="text-muted-foreground">{codeById.get(codeId)?.unit}</span>
                      </div>
                    </td>
                  ))}
                  <td className="border-l border-border" />
                  <td className="border-l border-border" />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-72">
              <Combobox
                aria-label="Add an employee"
                options={employees
                  .filter((person) => !form.rows.includes(person.id))
                  .map((person) => ({ value: String(person.id), label: person.name, description: [person.employee_number, person.craft].filter(Boolean).join(" · ") }))}
                value=""
                placeholder="+ Add employee"
                emptyText={employees.length ? "Everyone assigned is already on the grid." : "No one is assigned to this job."}
                onChange={(id) => set({ rows: [...form.rows, Number(id)] })}
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              disabled={employees.every((person) => form.rows.includes(person.id))}
              onClick={() => set({ rows: [...form.rows, ...employees.filter((person) => !form.rows.includes(person.id)).map((person) => person.id)] })}
            >
              <Users />
              Add everyone assigned
            </Button>
          </div>
        </section>

        {/* Equipment on site: names only */}
        <section className="grid gap-3">
          <h3 className="font-heading text-sm font-bold">Equipment on site</h3>
          <div className="flex flex-wrap gap-2">
            {form.equipment.length === 0 && <span className="text-sm text-muted-foreground">None added.</span>}
            {form.equipment.map((id) => {
              const item = equipmentById.get(id)
              return (
                <span key={id} className="inline-flex items-center gap-1 rounded-full bg-accent py-1 pr-1 pl-3 text-sm text-accent-foreground">
                  <Wrench className="size-3.5" />
                  {item ? `${item.unit_number} · ${item.description}` : "No longer on this job"}
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${item?.unit_number}`} onClick={() => set({ equipment: form.equipment.filter((other) => other !== id) })}>
                    <X />
                  </Button>
                </span>
              )
            })}
          </div>
          <div className="w-72">
            <Combobox
              aria-label="Add equipment"
              options={equipment
                .filter((item) => !form.equipment.includes(item.id))
                .map((item) => ({ value: String(item.id), label: `${item.unit_number} · ${item.description}`, description: item.model_number }))}
              value=""
              placeholder="+ Add equipment"
              emptyText={equipment.length ? "All assigned equipment is added." : "No equipment is assigned to this job."}
              onChange={(id) => set({ equipment: [...form.equipment, Number(id)] })}
            />
          </div>
        </section>

        <section className="grid gap-2">
          <label htmlFor="notes" className="font-heading text-sm font-bold">
            Notes for the day
          </label>
          <Textarea id="notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Weather, delays, visitors, incidents…" />
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <ErrorNote error={error} className="mr-auto" />
          <SuccessNote>{message}</SuccessNote>
          {existing && (
            <Button variant="outline" onClick={handleDelete}>
              <Trash2 />
              Delete report
            </Button>
          )}
          <Button onClick={handleSave} disabled={saving}>
            <Save />
            {existing ? "Save changes" : "Save daily report"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function RecentReports({ reports, employees, currentDate, onOpen }) {
  const names = new Map(employees.map((person) => [person.id, person.name]))
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reports filed for this job</CardTitle>
        <CardDescription>Newest first. Open one to correct it.</CardDescription>
      </CardHeader>
      <CardContent>
        {reports.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No reports yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {reports.map((report) => {
              const people = new Set(report.hours.map((cell) => cell.employee))
              return (
                <li key={report.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {formatDate(report.date)}
                      {report.foreman && <span className="font-normal text-muted-foreground"> · {report.foreman}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatNumber(report.total_hours, 2)} h by {people.size} {people.size === 1 ? "person" : "people"}
                      {people.size > 0 && ` (${[...people].map((id) => names.get(id) ?? "?").join(", ")})`} · {report.equipment.length} equipment
                      {report.notes && ` · ${report.notes}`}
                    </p>
                  </div>
                  <Button variant={report.date === currentDate ? "secondary" : "ghost"} size="sm" onClick={() => onOpen(report.date)} disabled={report.date === currentDate}>
                    {report.date === currentDate ? "Showing" : "Open"}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
