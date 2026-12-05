import { useState } from "react"
import { useNavigate } from "react-router"
import { ArrowRight, Calculator, ClipboardList, FileSpreadsheet, Plus, RotateCcw, Upload, X } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { StatRow, StatTile } from "@/components/stat-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { apiRequest } from "@/lib/api"
import { jobLabel, phaseLabel } from "@/lib/costs/constants"
import { applyLineChanges, crewHours, estimateTotals, parseNumber } from "@/lib/costs/estimate-math"
import { useJobScope } from "@/lib/costs/use-job-scope"
import { formatCurrency, formatDate, formatPercent } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { useLiveEdits } from "@/lib/use-live-edits"
import { EstimateCard } from "./estimate-card"
import { GroundImprovementHelper } from "./ground-improvement-helper"
import { NewJobCard } from "./new-job-card"
import { ErrorNote, JobScopeBar, LinkButton, LoadingNote, Notice, PageHeader, StatusBadge, SuccessNote, TextField } from "./shared"
import { SheetPicker } from "./sheet-picker"

// The Estimate page for one job: its details, the estimates that make up its
// bid (one per technique / template, uploaded from Excel or built here) and
// the combined totals. Winning the bid moves the job on to Planning.
export default function EstimatePage() {
  const scope = useJobScope()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const { job } = scope

  function openCreated(created) {
    setCreating(false)
    scope.reloadJobs()
    navigate(`/costs/estimate/${created.id}`)
  }

  // New job: import it from Excel, or enter it by hand (chosen in the card).
  const actions = (
    <Button variant={creating ? "outline" : "default"} onClick={() => setCreating(!creating)}>
      {creating ? <X /> : <Plus />}
      {creating ? "Cancel" : "New job"}
    </Button>
  )

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Costs · Estimate"
        title={job ? jobLabel(job) : "Estimate"}
        description={job ? [job.client, job.location].filter(Boolean).join(" · ") || "No client yet" : "Pick a job, or start a new one."}
        actions={actions}
      />

      <JobScopeBar basePath="/costs/estimate" {...scope} />

      <ErrorNote error={scope.error} />

      {creating && <NewJobCard units={scope.units} defaultUnit={scope.unitId} onCreated={openCreated} />}

      {scope.loading ? (
        <LoadingNote />
      ) : job ? (
        <JobEstimates key={job.id} job={job} onJobChanged={scope.reloadJobs} />
      ) : (
        !creating && (
          <Card>
            <CardContent>
              <EmptyState
                icon={ClipboardList}
                title={scope.jobId ? "Job not found" : "No job selected"}
                description={
                  scope.units.length === 0
                    ? "Add a business unit under Databases → Business Units first, then create a job here."
                    : "Choose a job above, or click New job to import one from Excel or enter it by hand."
                }
              />
            </CardContent>
          </Card>
        )
      )}
    </div>
  )
}

function JobEstimates({ job, onJobChanged }) {
  const estimates = useApi(`/costs/estimates/?job=${job.id}`)
  const options = useApi("/daq/options/")
  const equipment = useApi("/costs/equipment/?active=true") // shared by every estimate's equipment picker
  const navigate = useNavigate()
  const [error, setError] = useState(null)
  const techniques = options.data?.techniques ?? []

  // Returns true when the change was saved.
  async function updateJob(changes) {
    setError(null)
    try {
      await apiRequest(`/costs/jobs/${job.id}/`, { method: "PATCH", body: changes })
      onJobChanged()
      return true
    } catch (problem) {
      setError(problem)
      return false
    }
  }

  // Winning the bid gives the job its 5-6 digit job number and its final
  // contract value (asked for inline; the value starts at the total bid).
  const [winning, setWinning] = useState(false)
  const [won, setWon] = useState({ job_number: job.job_number ?? "", contract_value: "" })

  function startWinning() {
    setWon((current) => ({ ...current, contract_value: current.contract_value || String(Math.round(totalBid * 100) / 100) }))
    setWinning(true)
  }

  async function handleWon(event) {
    event.preventDefault()
    const contractValue = parseNumber(won.contract_value)
    if (!(contractValue > 0)) {
      setError("Enter the final contract value, e.g. 8300000.")
      return
    }
    const changes = { status: "won", phase: "planning", job_number: won.job_number.trim(), contract_value: contractValue }
    if (await updateJob(changes)) navigate(`/costs/planning/${job.id}`)
  }

  // Edits to lines and settings show at once and are saved in the background.
  const lineEdits = useLiveEdits((id, changes) => apiRequest(`/costs/estimate-lines/${id}/`, { method: "PATCH", body: changes }))
  const settingEdits = useLiveEdits((id, changes) => apiRequest(`/costs/estimates/${id}/`, { method: "PATCH", body: changes }))
  const list = (estimates.data ?? []).map((estimate) => liveEstimate(estimate, lineEdits, settingEdits))

  const totalCost = list.reduce((sum, item) => sum + item.totals.total_cost, 0)
  const totalBid = list.reduce((sum, item) => sum + item.totals.total_bid, 0)
  const isEstimate = job.phase === "estimate"

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <span className="text-sm">
          Status: <StatusBadge status={job.status} />
        </span>
        {isEstimate &&
          (job.status === "lost" ? (
            <Button variant="outline" size="sm" onClick={() => updateJob({ status: "pending" })}>
              <RotateCcw />
              Reopen bid
            </Button>
          ) : winning ? (
            <form onSubmit={handleWon} className="flex flex-wrap items-center gap-2">
              <label htmlFor="won-job-number" className="text-sm">
                Job number
              </label>
              <Input
                id="won-job-number"
                className="h-7 w-28"
                value={won.job_number}
                onChange={(e) => setWon({ ...won, job_number: e.target.value })}
                placeholder="e.g. 12345"
                inputMode="numeric"
                pattern="[0-9]{5,6}"
                maxLength={6}
                title="5 or 6 digits"
                required
                autoFocus
              />
              <label htmlFor="won-contract-value" className="text-sm">
                Final contract value $
              </label>
              <Input
                id="won-contract-value"
                className="h-7 w-36 text-right tabular-nums"
                value={won.contract_value}
                onChange={(e) => setWon({ ...won, contract_value: e.target.value })}
                inputMode="decimal"
                required
                title={`The bid was ${formatCurrency(totalBid)}`}
              />
              <Button size="sm" type="submit">
                Mark won · move to planning
                <ArrowRight />
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setWinning(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={() => updateJob({ status: "lost" })}>
                <X />
                Mark lost
              </Button>
              <Button size="sm" onClick={startWinning}>
                Won · move to planning
                <ArrowRight />
              </Button>
            </>
          ))}
        <ErrorNote error={error} />
      </div>

      {!isEstimate && (
        <Notice action={<LinkButton to={`/costs/${job.phase}/${job.id}`}>Open {phaseLabel(job.phase).toLowerCase()}</LinkButton>}>
          This job was won and is now in {phaseLabel(job.phase)}. Changes to its estimates here update the budgets of the cost
          codes built from them.
        </Notice>
      )}

      <StatRow>
        {job.contract_value != null ? (
          <StatTile
            label="Contract value"
            value={formatCurrency(job.contract_value, { compact: true })}
            detail={`${formatCurrency(job.contract_value)} · ${formatCurrency(job.contract_value - totalBid)} vs bid`}
          />
        ) : (
          <StatTile label="Estimates" value={list.length} detail="Techniques / templates in this bid" />
        )}
        <StatTile label="Total cost" value={formatCurrency(totalCost, { compact: true })} detail={formatCurrency(totalCost)} />
        <StatTile label="Total bid" value={formatCurrency(totalBid, { compact: true })} detail={formatCurrency(totalBid)} />
        <StatTile
          label="Margin"
          value={formatPercent(totalBid ? (totalBid - totalCost) / totalBid : null)}
          detail={formatCurrency(totalBid - totalCost)}
        />
      </StatRow>

      {estimates.data && list.length === 0 && (
        <Notice>
          This job has no bid yet. Under <span className="font-medium">Add an estimate</span>, upload its Excel estimate or start a blank
          estimate and build the bid in the grid.
        </Notice>
      )}

      {list.length > 1 && (
        <CombinedTotals estimates={list.map((item) => ({ ...item.estimate, totals: item.totals }))} totalCost={totalCost} totalBid={totalBid} />
      )}

      <JobDetailsCard job={job} onSave={updateJob} />

      <AddEstimateCard job={job} techniques={techniques} onAdded={estimates.reload} />

      <ErrorNote error={estimates.error} />
      {estimates.loading && !estimates.data && <LoadingNote>Loading estimates…</LoadingNote>}
      {list.map((item) => (
        <EstimateCard
          key={item.estimate.id}
          {...item}
          equipmentList={equipment.data ?? []}
          onEditLine={lineEdits.edit}
          onEditSettings={(changes) => settingEdits.edit(item.estimate.id, changes)}
          onStructureChanged={estimates.reload}
        />
      ))}
    </>
  )
}

// Estimate fields edited on the card, outside the grid.
const SETTINGS = ["labor_markup", "sales_tax_pct", "margin_pct", "bond_pct", "job_quantities"]

// An estimate as it is on screen: the saved lines and settings with any
// unsaved changes applied, and totals worked out from them.
function liveEstimate(estimate, lineEdits, settingEdits) {
  const hours = crewHours(estimate)
  const lines = estimate.lines.map((line) => applyLineChanges(lineEdits.saved[line.id] ?? line, lineEdits.pending[line.id], hours))
  const savedSettings = settingEdits.saved[estimate.id] ?? estimate
  const settings = {
    ...Object.fromEntries(SETTINGS.map((name) => [name, savedSettings[name]])),
    ...settingEdits.pending[estimate.id],
  }
  const companyEquipment = estimate.equipment_items.reduce((sum, item) => sum + item.cost, 0)
  const lineFailed = lineEdits.failed && lines.some((line) => line.id === lineEdits.failed.id)
  return {
    estimate,
    lines,
    settings,
    totals: estimateTotals(lines, settings, companyEquipment),
    saving: Boolean(settingEdits.pending[estimate.id]) || lines.some((line) => lineEdits.pending[line.id]),
    saveError: lineFailed ? lineEdits.failed.error : settingEdits.failed?.id === estimate.id ? settingEdits.failed.error : null,
  }
}

// One row per estimate, adding up to the job's bid.
function CombinedTotals({ estimates, totalCost, totalBid }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Combined bid</CardTitle>
        <CardDescription>All estimates for this job together; the cost report combines them the same way.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Estimate</TableHead>
              <TableHead>Technique</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Bid</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {estimates.map((estimate) => (
              <TableRow key={estimate.id}>
                <TableCell>{estimate.title}</TableCell>
                <TableCell>{estimate.technique_label}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrency(estimate.totals.total_cost)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrency(estimate.totals.total_bid)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>Job total</TableCell>
              <TableCell className="text-right tabular-nums">{formatCurrency(totalCost)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatCurrency(totalBid)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  )
}

function JobDetailsCard({ job, onSave }) {
  const [form, setForm] = useState({
    number: job.number,
    job_number: job.job_number ?? "",
    name: job.name,
    client: job.client,
    location: job.location,
    estimator: job.estimator,
    bid_date: job.bid_date ?? "",
    contract_value: job.contract_value ?? "",
    notes: job.notes,
  })
  const [saved, setSaved] = useState(false)
  const set = (changes) => {
    setForm((current) => ({ ...current, ...changes }))
    setSaved(false)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const contractValue = form.contract_value === "" ? null : parseNumber(form.contract_value)
    // A failed save shows its error above the page.
    if (await onSave({ ...form, bid_date: form.bid_date || null, contract_value: contractValue })) setSaved(true)
  }

  const checkedBy = job.details_verified_at
    ? ` · Imported from Excel; details checked by ${job.details_verified_by_name || "a user"} on ${formatDate(job.details_verified_at.slice(0, 10))}`
    : ""

  return (
    <Card>
      <CardHeader>
        <CardTitle>Job details</CardTitle>
        <CardDescription>
          Business unit: {job.business_unit_name}
          {checkedBy}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextField label="Bid number" value={form.number} onChange={(number) => set({ number })} required />
          <TextField
            label="Job number"
            value={form.job_number}
            onChange={(job_number) => set({ job_number })}
            placeholder={job.status === "won" ? "" : "Given when the bid is won"}
            inputMode="numeric"
            pattern="[0-9]{5,6}"
            maxLength={6}
            title="5 or 6 digits"
          />
          <TextField label="Job name" value={form.name} onChange={(name) => set({ name })} required />
          <TextField label="Client (for)" value={form.client} onChange={(client) => set({ client })} />
          <TextField label="Location" value={form.location} onChange={(location) => set({ location })} />
          <TextField label="Estimator" value={form.estimator} onChange={(estimator) => set({ estimator })} />
          <TextField label="Bid date" type="date" value={form.bid_date} onChange={(bid_date) => set({ bid_date })} />
          <TextField
            label="Contract value $"
            value={form.contract_value}
            onChange={(contract_value) => set({ contract_value })}
            placeholder={job.status === "won" ? "" : "Entered when the bid is won"}
            inputMode="decimal"
            className="text-right tabular-nums"
          />
          <Field className="sm:col-span-2 lg:col-span-3">
            <FieldLabel htmlFor="job-notes">Notes</FieldLabel>
            <Textarea id="job-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="outline">
              Save details
            </Button>
            <SuccessNote>{saved && "Saved."}</SuccessNote>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

// Add an estimate to the job: upload a sheet from the Excel estimate (step 1
// finds the estimate sheets in the workbook, step 2 loads the chosen ones), or
// start a blank one to fill in here.
function AddEstimateCard({ job, techniques, onAdded }) {
  const [file, setFile] = useState(null)
  const [sheets, setSheets] = useState(null) // [{ name, ..., technique, chosen }]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  // template: null = the technique's own template (if it has one), "" = empty sheet
  const [blank, setBlank] = useState({ technique: "", title: "", template: null })
  const [helper, setHelper] = useState(null) // { method, title } while the soil mix / jet grout helper is open
  const templates = useApi("/costs/estimates/templates/")
  const allTemplates = templates.data ?? []
  const matching = allTemplates.filter((template) => template.technique === blank.technique)
  const others = allTemplates.filter((template) => template.technique !== blank.technique && !template.helper)
  const templateId = blank.template ?? matching[0]?.id ?? ""
  const chosenTemplate = allTemplates.find((template) => template.id === templateId)

  const chooseTechnique = (technique) => setBlank({ ...blank, technique, template: null })

  async function handleFile(chosen) {
    setFile(chosen)
    setSheets(null)
    setError(null)
    setMessage(null)
    if (!chosen) return
    setBusy(true)
    try {
      const formData = new FormData()
      formData.append("file", chosen)
      const result = await apiRequest("/costs/estimates/inspect/", { method: "POST", formData })
      setSheets(result.sheets.map((sheet) => ({ ...sheet, technique: sheet.suggested_technique, chosen: true, verified: false })))
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(false)
    }
  }

  async function handleLoad() {
    setBusy(true)
    setError(null)
    const loaded = []
    try {
      for (const sheet of sheets.filter((item) => item.chosen)) {
        const formData = new FormData()
        formData.append("file", file)
        formData.append("job", job.id)
        formData.append("technique", sheet.technique)
        formData.append("sheet", sheet.name)
        formData.append("verified", String(sheet.verified))
        await apiRequest("/costs/estimates/upload/", { method: "POST", formData })
        loaded.push(sheet.name)
      }
      setMessage(`Loaded ${loaded.join(" and ")}.`)
      setFile(null)
      setSheets(null)
    } catch (problem) {
      setError(problem)
      if (loaded.length) setMessage(`Loaded ${loaded.join(" and ")} before the error.`)
    } finally {
      setBusy(false)
      if (loaded.length) onAdded()
    }
  }

  async function handleBlank(event) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    if (chosenTemplate?.helper) {
      setHelper({ method: chosenTemplate.helper, title: blank.title })
      return
    }
    try {
      await apiRequest("/costs/estimates/", {
        method: "POST",
        body: { job: job.id, technique: blank.technique, title: blank.title, start_from: templateId },
      })
      setMessage(`Added ${blank.title}${chosenTemplate ? ` from the ${chosenTemplate.label} template` : ""}.`)
      setBlank({ technique: "", title: "", template: null })
      onAdded()
    } catch (problem) {
      setError(problem)
    }
  }

  const updateSheet = (name, changes) =>
    setSheets((current) => current.map((sheet) => (sheet.name === name ? { ...sheet, ...changes } : sheet)))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add an estimate</CardTitle>
        <CardDescription>
          Upload the Excel estimate (each technique's sheet uses its own template), or start a blank estimate. A job can have
          several estimates; they're combined into one bid and one cost report.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <label className="flex cursor-pointer flex-wrap items-center gap-3 rounded-lg border border-dashed border-input px-4 py-4 hover:border-primary/50 hover:bg-accent/40">
          <input
            type="file"
            accept=".xlsx,.xlsm"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files[0] ?? null)
              e.target.value = ""
            }}
          />
          <FileSpreadsheet className="size-5 text-primary" />
          <span className="text-sm font-medium">{file ? file.name : "Choose an Excel estimate (.xlsx)"}</span>
          <span className="text-xs text-muted-foreground">The sheets are checked before anything is saved.</span>
        </label>

        {sheets && (
          <div className="grid gap-3">
            <p className="text-sm">
              Estimate sheets found in this workbook. Choose which to load, and check each one's technique (it's a guess from the sheet's
              name):
            </p>
            <SheetPicker sheets={sheets} techniques={techniques} onChange={updateSheet} />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={handleLoad}
                disabled={busy || !sheets.some((sheet) => sheet.chosen) || sheets.some((sheet) => sheet.chosen && !sheet.verified)}
              >
                <Upload />
                Load {sheets.filter((sheet) => sheet.chosen).length} sheet(s)
              </Button>
              {sheets.some((sheet) => sheet.chosen && !sheet.verified) && (
                <span className="text-xs text-destructive">Check the technique of every sheet to load.</span>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleBlank} className="grid gap-3 border-t border-border pt-4">
          <p className="text-sm font-medium">Or build one here from a template</p>
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-56">
              <FieldLabel htmlFor="blank-technique">Technique</FieldLabel>
              <NativeSelect id="blank-technique" required value={blank.technique} onChange={(e) => chooseTechnique(e.target.value)}>
                <option value="" disabled>
                  Choose a technique
                </option>
                {techniques.map((technique) => (
                  <option key={technique.value} value={technique.value}>
                    {technique.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field className="w-72">
              <FieldLabel htmlFor="blank-template">Start from</FieldLabel>
              <NativeSelect id="blank-template" value={templateId} onChange={(e) => setBlank({ ...blank, template: e.target.value })} disabled={!blank.technique}>
                {templates.loading && !templates.data && <option value="">Loading templates…</option>}
                {matching.length > 0 && (
                  <optgroup label="For this technique">
                    {matching.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.helper ? `${template.label} (calculator)` : `${template.label} template · ${template.lines} lines`}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="">Empty sheet (no lines)</option>
                {others.length > 0 && (
                  <optgroup label="Other techniques' templates">
                    {others.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.label} template · {template.lines} lines
                      </option>
                    ))}
                  </optgroup>
                )}
              </NativeSelect>
            </Field>
            <Field className="w-64">
              <FieldLabel htmlFor="blank-title">Title</FieldLabel>
              <Input id="blank-title" required value={blank.title} onChange={(e) => setBlank({ ...blank, title: e.target.value })} placeholder="e.g. Lagging wall – Phase 2" />
            </Field>
            <Button type="submit" variant="outline" disabled={!blank.technique}>
              {chosenTemplate?.helper ? <Calculator /> : <Plus />}
              {chosenTemplate?.helper ? "Open the calculator" : "Add estimate"}
            </Button>
          </div>
          <ErrorNote error={templates.error} />
          {templates.data && !templates.data.some((template) => !template.helper) && (
            <p className="text-xs text-muted-foreground">
              No company template workbooks are installed, so hand-built estimates start from an empty sheet (the soil mixing and jet grout
              calculators still work). See backend/costs/templates/README.md.
            </p>
          )}
          {chosenTemplate && (
            <p className="text-xs text-muted-foreground">
              {chosenTemplate.helper
                ? "Work out the quantities, shifts and materials with the calculator, then the estimate is built from its results plus the ground improvement indirects."
                : `The company's ${chosenTemplate.label} sheet: its crew, markups and ${chosenTemplate.lines} lines with their unit costs (${chosenTemplate.sections.join(", ")}). Quantities start at the template's values; change them in the sheet.`}
            </p>
          )}
        </form>

        {helper && (
          <GroundImprovementHelper
            key={helper.method}
            job={job}
            method={helper.method}
            title={helper.title}
            onClose={() => setHelper(null)}
            onCreated={() => {
              setMessage("Estimate created from the calculator. Open it below to add or change indirects.")
              setHelper(null)
              setBlank({ technique: "", title: "", template: null })
              onAdded()
            }}
          />
        )}

        {busy && <LoadingNote>Reading the workbook…</LoadingNote>}
        <ErrorNote error={error} />
        <SuccessNote>{message}</SuccessNote>
      </CardContent>
    </Card>
  )
}
