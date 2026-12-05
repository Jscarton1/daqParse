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
import { cn } from "@/lib/utils"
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
  const components = useApi(`/costs/cost-code-components/?job=${job.id}`)
  // Kept here (not in the editor) so it survives the editor reloading after a save.
  const [saved, setSaved] = useState(null) // { date, text }

  if (!employees.data || !equipment.data || !codes.data || !reports.data || !components.data) {
    return (
      <>
        <ErrorNote error={employees.error ?? equipment.error ?? codes.error ?? reports.error ?? components.error} />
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
        // Only labor codes can be booked on a daily report.
        codes={leafCodes(codes.data).filter((code) => code.is_labor)}
        components={components.data}
        message={saved?.date === date ? saved.text : null}
        onMessage={(text) => setSaved(text ? { date, text } : null)}
        onSaved={() => {
          reports.reload()
          components.reload()
        }}
      />
      <RecentReports reports={reports.data} employees={employees.data} currentDate={date} onOpen={onOpenDate} />
    </>
  )
}

const cellKey = (employeeId, codeId) => `${employeeId}:${codeId}`

function startingState(existing, previous) {
  const source = existing ?? previous
  if (!source) return { rows: [], columns: [], hours: {}, quantities: {}, components: [], equipment: [], foreman: "", notes: "" }
  const rows = [...new Set(source.hours.map((cell) => cell.employee))]
  const columns = [...new Set([...source.hours.map((cell) => cell.cost_code), ...source.quantities.map((row) => row.cost_code)])]
  return {
    rows,
    columns,
    // A copied day keeps who and what, but not the hours or quantities.
    hours: existing ? Object.fromEntries(existing.hours.map((cell) => [cellKey(cell.employee, cell.cost_code), String(cell.hours)])) : {},
    quantities: existing ? Object.fromEntries(existing.quantities.map((row) => [row.cost_code, String(row.quantity)])) : {},
    components: existing ? [...(existing.components ?? [])] : [],
    equipment: [...source.equipment],
    foreman: source.foreman,
    notes: existing ? existing.notes : "",
  }
}

function ReportEditor({ job, date, existing, previous, employees, equipment, codes, components, message, onMessage, onSaved }) {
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
  const componentById = new Map(components.map((item) => [item.id, item]))
  const componentsOf = (codeId) => components.filter((item) => item.cost_code === codeId)
  const removeColumn = (codeId) =>
    set({
      columns: form.columns.filter((id) => id !== codeId),
      components: form.components.filter((id) => componentById.get(id)?.cost_code !== codeId),
    })

  // Ticking piles fills the code's quantity with their total (it can still be typed over).
  function setPicked(codeId, ids) {
    const others = form.components.filter((id) => componentById.get(id)?.cost_code !== codeId)
    const total = ids.reduce((sum, id) => sum + (componentById.get(id)?.quantity ?? 0), 0)
    set({
      components: [...others, ...ids],
      quantities: { ...form.quantities, [codeId]: ids.length ? String(Math.round(total * 1000) / 1000) : "" },
    })
  }
  const pickedOf = (codeId) => form.components.filter((id) => componentById.get(id)?.cost_code === codeId)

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
    const body = {
      job: job.id,
      date,
      foreman: form.foreman,
      notes: form.notes,
      hours,
      quantities,
      components: form.components.filter((id) => form.columns.includes(componentById.get(id)?.cost_code)),
      equipment: form.equipment,
    }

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
    !codes.length && "the job has no labor cost codes",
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
          <p className="-mt-2 text-xs text-muted-foreground">Columns are the job's labor cost codes; only labor codes can be booked here.</p>
          <div className="min-h-72 overflow-x-auto rounded-lg ring-1 ring-foreground/10">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-primary/10 text-xs">
                <tr>
                  <th className="sticky left-0 z-10 min-w-56 bg-[color-mix(in_oklab,var(--primary)_10%,var(--card))] px-3 py-3 text-left font-medium">Employee</th>
                  {form.columns.map((codeId) => {
                    const code = codeById.get(codeId)
                    return (
                      <th key={codeId} className="min-w-36 border-l border-border px-2 py-3 text-left align-top font-medium">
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
                      placeholder="+ Labor cost code column"
                      emptyText={codes.length ? "All labor codes are already columns." : "This job has no labor cost codes yet."}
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
                {form.rows.map((employeeId, index) => {
                  const person = employeeById.get(employeeId)
                  const stripe = index % 2 ? "bg-muted/40" : ""
                  return (
                    <tr key={employeeId} className={`border-t border-border ${stripe}`}>
                      <td className={`sticky left-0 z-10 px-3 py-2.5 ${index % 2 ? "bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))]" : "bg-card"}`}>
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
                        <td key={codeId} className="border-l border-border px-2 py-2.5">
                          <Input
                            type="number"
                            min="0"
                            max="24"
                            step="0.25"
                            aria-label={`${person?.name} hours on ${codeById.get(codeId)?.wbs}`}
                            value={form.hours[cellKey(employeeId, codeId)] ?? ""}
                            onChange={(e) => set({ hours: { ...form.hours, [cellKey(employeeId, codeId)]: e.target.value } })}
                            className="h-9 w-24 bg-card text-right tabular-nums"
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
                  {form.columns.map((codeId) => {
                    const picked = pickedOf(codeId).length
                    return (
                      <td key={codeId} className="border-l border-border px-2 py-1.5">
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            step="any"
                            aria-label={`Quantity on ${codeById.get(codeId)?.wbs}`}
                            value={form.quantities[codeId] ?? ""}
                            onChange={(e) => set({ quantities: { ...form.quantities, [codeId]: e.target.value } })}
                            className="h-9 w-24 bg-card text-right tabular-nums"
                          />
                          <span className="text-muted-foreground">{codeById.get(codeId)?.unit}</span>
                        </div>
                        {componentsOf(codeId).length > 0 && (
                          <span className="mt-0.5 block text-[11px] text-primary">
                            {picked ? `${picked} pile${picked === 1 ? "" : "s"} completed` : "Pick piles below"}
                          </span>
                        )}
                      </td>
                    )
                  })}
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

        {/* Piles (components) completed today, for the columns whose codes have them */}
        {form.columns.some((codeId) => componentsOf(codeId).length > 0) && (
          <section className="grid gap-3">
            <h3 className="font-heading text-sm font-bold">Piles completed today</h3>
            <p className="-mt-2 text-xs text-muted-foreground">
              Tick the components finished on this report. Each can be completed once; the code's quantity claimed is their total.
            </p>
            <div className="grid gap-3 xl:grid-cols-2">
              {form.columns
                .filter((codeId) => componentsOf(codeId).length > 0)
                .map((codeId) => (
                  <ComponentPicker
                    key={codeId}
                    code={codeById.get(codeId)}
                    items={componentsOf(codeId)}
                    reportId={existing?.id ?? null}
                    picked={pickedOf(codeId)}
                    onChange={(ids) => setPicked(codeId, ids)}
                  />
                ))}
            </div>
          </section>
        )}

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

// One code's components (piles). Those still to do, or already on this
// report, can be ticked; ones completed on other reports are listed apart.
function ComponentPicker({ code, items, reportId, picked, onChange }) {
  const [query, setQuery] = useState("")
  const pickedSet = new Set(picked)
  const doneElsewhere = items.filter((item) => item.completed_report && item.completed_report !== reportId)
  const available = items.filter((item) => !item.completed_report || item.completed_report === reportId)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = available.filter((item) => words.every((word) => `${item.name} ${item.note}`.toLowerCase().includes(word)))
  const total = items.filter((item) => pickedSet.has(item.id)).reduce((sum, item) => sum + item.quantity, 0)
  const toggle = (id) => onChange(pickedSet.has(id) ? picked.filter((other) => other !== id) : [...picked, id])

  return (
    <div className="grid content-start gap-2 rounded-lg bg-primary/5 p-3 ring-1 ring-primary/20">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold tabular-nums">{code?.wbs}</span>
        <span className="min-w-0 flex-1 truncate text-sm">{code?.description}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {picked.length} ticked · {formatNumber(total, 2)} {code?.unit} · {available.length - picked.length} left · {doneElsewhere.length} done before
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {available.length > 8 && (
          <Input
            aria-label={`Search ${code?.wbs} components`}
            placeholder="Search piles…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-48 bg-card text-sm"
          />
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={shown.every((item) => pickedSet.has(item.id))}
          onClick={() => onChange([...new Set([...picked, ...shown.map((item) => item.id)])])}
        >
          Tick all {query ? "shown" : ""}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={!picked.length} onClick={() => onChange([])}>
          Clear
        </Button>
      </div>
      {available.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Every component of this code is completed.</p>
      ) : (
        <ul className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
          {shown.map((item) => {
            const checked = pickedSet.has(item.id)
            return (
              <li key={item.id}>
                <label
                  title={item.note || undefined}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ring-1 has-focus-visible:ring-2 has-focus-visible:ring-ring",
                    checked ? "bg-primary/15 ring-primary/40" : "bg-card ring-foreground/10 hover:bg-muted"
                  )}
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(item.id)} className="size-4 accent-primary" />
                  <span className="min-w-0 truncate font-medium">{item.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{formatNumber(item.quantity, 2)}</span>
                </label>
              </li>
            )
          })}
          {shown.length === 0 && <li className="col-span-full py-2 text-sm text-muted-foreground">No pile matches “{query}”.</li>}
        </ul>
      )}
      {doneElsewhere.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Completed on earlier reports ({doneElsewhere.length})</summary>
          <p className="mt-1 leading-relaxed">
            {doneElsewhere.map((item) => `${item.name} (${formatDate(item.completed_on)})`).join(", ")}
          </p>
        </details>
      )}
    </div>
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
