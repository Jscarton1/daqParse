import { useState } from "react"
import { Link } from "react-router"
import { CircleAlert, CircleCheck, FileSpreadsheet, PencilLine, Plus, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { apiRequest } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, LoadingNote, TextField } from "./shared"
import { SheetPicker } from "./sheet-picker"

const WAYS = [
  {
    id: "excel",
    icon: FileSpreadsheet,
    title: "Import from Excel",
    text: "Read the job details and the bid from the Excel estimate. You check each value before anything is saved.",
  },
  {
    id: "manual",
    icon: PencilLine,
    title: "Enter manually",
    text: "Type the job details. Then build the bid in the estimate grid, or upload its Excel estimate later.",
  },
]

// "New job": start a job either from its Excel estimate or by hand.
export function NewJobCard({ units, defaultUnit, onCreated }) {
  const [way, setWay] = useState("excel")
  return (
    <Card>
      <CardHeader>
        <CardTitle>New job</CardTitle>
        <CardDescription>Starts in the Estimate phase as a pending bid.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div role="radiogroup" aria-label="How to start the job" className="grid gap-3 sm:grid-cols-2">
          {WAYS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={way === item.id}
              onClick={() => setWay(item.id)}
              className={cn(
                "flex items-start gap-3 rounded-xl px-4 py-3 text-left ring-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                way === item.id ? "bg-accent ring-primary" : "ring-foreground/10 hover:bg-accent/40"
              )}
            >
              <item.icon className={cn("mt-0.5 size-5 shrink-0", way === item.id ? "text-primary" : "text-muted-foreground")} />
              <span>
                <span className="block text-sm font-medium">{item.title}</span>
                <span className="block text-xs text-muted-foreground">{item.text}</span>
              </span>
            </button>
          ))}
        </div>
        {way === "excel" ? <ImportJobForm units={units} onCreated={onCreated} /> : <ManualJobForm units={units} defaultUnit={defaultUnit} onCreated={onCreated} />}
      </CardContent>
    </Card>
  )
}

// ---- Enter manually ----------------------------------------------------------

function ManualJobForm({ units, defaultUnit, onCreated }) {
  const [form, setForm] = useState({ number: "", name: "", client: "", location: "", estimator: "", business_unit: defaultUnit ?? "", bid_date: "" })
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (changes) => setForm((current) => ({ ...current, ...changes }))

  async function handleSubmit(event) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onCreated(await apiRequest("/costs/jobs/", { method: "POST", body: { ...form, bid_date: form.bid_date || null } }))
    } catch (problem) {
      setError(problem)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <TextField label="Bid number" value={form.number} onChange={(number) => set({ number })} placeholder="e.g. B26.056" required />
      <TextField label="Job name" value={form.name} onChange={(name) => set({ name })} required />
      <Field>
        <FieldLabel>Business unit</FieldLabel>
        <Combobox
          aria-label="Business unit"
          options={units.map((unit) => ({ value: String(unit.id), label: unit.name }))}
          value={form.business_unit}
          onChange={(business_unit) => set({ business_unit })}
          placeholder="Choose a business unit"
        />
      </Field>
      <TextField label="Client (for)" value={form.client} onChange={(client) => set({ client })} />
      <TextField label="Location" value={form.location} onChange={(location) => set({ location })} />
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Estimator" value={form.estimator} onChange={(estimator) => set({ estimator })} />
        <TextField label="Bid date" type="date" value={form.bid_date} onChange={(bid_date) => set({ bid_date })} />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
        <Button type="submit" disabled={saving || !form.business_unit}>
          <Plus />
          Create job
        </Button>
        <span className="text-xs text-muted-foreground">Next, add the bid: upload its Excel estimate or start a blank one.</span>
        <ErrorNote error={error} />
      </div>
    </form>
  )
}

// ---- Import from Excel -------------------------------------------------------

// The job's details read from the sheet header, in form order.
// required: the job can't be created without it.
const FIELDS = [
  { key: "number", label: "Bid number", required: true, placeholder: "e.g. B26.056" },
  { key: "name", label: "Job name", required: true },
  { key: "client", label: "Client (for)" },
  { key: "location", label: "Location" },
  { key: "estimator", label: "Estimator" },
  { key: "bid_date", label: "Bid date", type: "date" },
]

// 1. Choose the workbook. Django reads the job's details from the sheet header
//    (FILE NAME = bid number, JOB NAME, FOR, LOCATION, ESTIMATOR, BIDS / BID
//    DATE), suggests the business unit and each sheet's technique.
// 2. Check everything that was read: each value has a "Checked" box, and the
//    job can't be created until every one is ticked. Typing a value yourself
//    counts as checking it. Anything the sheet didn't have is flagged.
// 3. Create: the job and the chosen sheets' estimates are saved together, with
//    a note of who checked the details.
function ImportJobForm({ units, onCreated }) {
  const options = useApi("/daq/options/")
  const techniques = options.data?.techniques ?? []
  const [file, setFile] = useState(null)
  const [found, setFound] = useState(null) // what the sheet said
  const [form, setForm] = useState({})
  const [checked, setChecked] = useState({}) // field -> checked by the user
  const [sheets, setSheets] = useState([])
  const [busy, setBusy] = useState(null) // "reading" | "creating"
  const [error, setError] = useState(null)

  // Typing (or picking) a value yourself means you've checked it.
  const set = (changes) => {
    setForm((current) => ({ ...current, ...changes }))
    setChecked((current) => ({ ...current, ...Object.fromEntries(Object.keys(changes).map((key) => [key, true])) }))
  }

  async function handleFile(chosen) {
    setFile(chosen)
    setFound(null)
    setError(null)
    if (!chosen) return
    setBusy("reading")
    try {
      const formData = new FormData()
      formData.append("file", chosen)
      const result = await apiRequest("/costs/jobs/inspect-sheet/", { method: "POST", formData })
      setFound(result)
      setForm({
        ...Object.fromEntries(FIELDS.map(({ key }) => [key, result.fields[key]?.value ?? ""])),
        business_unit: result.business_unit ? String(result.business_unit.id) : "",
      })
      setChecked({})
      setSheets(result.sheets.map((sheet) => ({ ...sheet, technique: sheet.suggested_technique, chosen: true, verified: false })))
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(null)
    }
  }

  // Values that came from the sheet (and so need checking), and what's still unchecked.
  const fromSheet = found
    ? [
        ...FIELDS.filter(({ key }) => found.fields[key]?.value != null).map(({ key, label }) => ({ key, label })),
        ...(found.business_unit ? [{ key: "business_unit", label: "Business unit" }] : []),
      ]
    : []
  const chosenSheets = sheets.filter((sheet) => sheet.chosen)
  const unchecked = [
    ...fromSheet.filter(({ key }) => !checked[key]).map(({ label }) => label),
    ...chosenSheets.filter((sheet) => !sheet.verified).map((sheet) => `technique of "${sheet.name}"`),
  ]
  const toCheck = fromSheet.length + chosenSheets.length
  const missing = found ? FIELDS.filter(({ key }) => found.fields[key]?.value == null) : []
  const unitMissing = found && !found.business_unit

  async function handleCreate(event) {
    event.preventDefault()
    setError(null)
    if (!form.business_unit) {
      setError("Choose the business unit.")
      return
    }
    const optionalBlank = missing.filter((field) => !field.required && !form[field.key])
    if (
      optionalBlank.length &&
      !window.confirm(
        `${optionalBlank.map((field) => field.label).join(", ")} ${optionalBlank.length === 1 ? "wasn't" : "weren't"} in the sheet and ${optionalBlank.length === 1 ? "is" : "are"} still blank. Create the job without ${optionalBlank.length === 1 ? "it" : "them"}?`
      )
    )
      return

    setBusy("creating")
    try {
      const formData = new FormData()
      formData.append("file", file)
      for (const [key, value] of Object.entries(form)) formData.append(key, value ?? "")
      formData.append("verified", "true")
      formData.append("sheets", JSON.stringify(chosenSheets.map(({ name, technique, verified }) => ({ name, technique, verified }))))
      onCreated(await apiRequest("/costs/jobs/from-sheet/", { method: "POST", formData }))
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="grid gap-5">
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
        <span className="text-sm font-medium">{file ? file.name : "Choose the Excel estimate (.xlsx)"}</span>
        <span className="text-xs text-muted-foreground">Nothing is saved until you press Create job.</span>
      </label>

      {busy === "reading" && <LoadingNote>Reading the workbook…</LoadingNote>}

      {found && (
        <form onSubmit={handleCreate} className="grid gap-5">
          {(missing.length > 0 || unitMissing) && (
            <div role="alert" className="flex items-start gap-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div>
                <p className="font-medium">
                  Not found in the sheet: {[...missing.map((field) => field.label), ...(unitMissing ? ["Business unit"] : [])].join(", ")}.
                </p>
                <p className="text-muted-foreground">
                  Fill {missing.length + (unitMissing ? 1 : 0) === 1 ? "it" : "them"} in below. The bid number, job name and business unit
                  are needed to create the job.
                </p>
              </div>
            </div>
          )}
          {found.existing_job && form.number.trim().toUpperCase() === found.fields.number.value?.toUpperCase() && (
            <div className="flex items-start gap-3 rounded-xl bg-accent px-4 py-3 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                A job with this bid number already exists:{" "}
                <Link to={`/costs/estimate/${found.existing_job.id}`} className="font-medium text-primary underline">
                  {found.existing_job.label}
                </Link>
                . Open it to add these sheets as estimates there, or change the bid number to start a separate job.
              </p>
            </div>
          )}

          <p className="text-sm text-muted-foreground">
            Compare each value with the workbook and tick <span className="font-medium text-foreground">Checked</span>. Change anything
            that's wrong; a value you type yourself counts as checked.
          </p>

          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {FIELDS.map((field) => {
              const info = found.fields[field.key]
              const notFound = info?.value == null
              return (
                <Field key={field.key}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor={`sheet-${field.key}`}>
                      {field.label}
                      {field.required && <span className="text-destructive"> *</span>}
                    </FieldLabel>
                    {!notFound && (
                      <CheckBox label={field.label} checked={Boolean(checked[field.key])} onChange={(value) => setChecked({ ...checked, [field.key]: value })} />
                    )}
                  </div>
                  <Input
                    id={`sheet-${field.key}`}
                    type={field.type ?? "text"}
                    value={form[field.key] ?? ""}
                    onChange={(e) => set({ [field.key]: e.target.value })}
                    placeholder={field.placeholder}
                    required={field.required}
                    aria-invalid={(notFound && !form[field.key]) || undefined}
                  />
                  <FoundNote info={info} onUse={(value) => set({ [field.key]: value })} />
                </Field>
              )
            })}
            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="sheet-business-unit">
                  Business unit<span className="text-destructive"> *</span>
                </FieldLabel>
                {!unitMissing && (
                  <CheckBox label="Business unit" checked={Boolean(checked.business_unit)} onChange={(value) => setChecked({ ...checked, business_unit: value })} />
                )}
              </div>
              <Combobox
                id="sheet-business-unit"
                options={units.map((unit) => ({ value: String(unit.id), label: unit.name }))}
                value={form.business_unit}
                onChange={(business_unit) => set({ business_unit })}
                placeholder="Choose a business unit"
              />
              <p className={cn("flex items-start gap-1 text-xs", unitMissing ? "text-destructive" : "text-muted-foreground")}>
                {unitMissing ? <CircleAlert className="mt-0.5 size-3 shrink-0" /> : <CircleCheck className="mt-0.5 size-3 shrink-0 text-primary" />}
                {unitMissing ? "Not named in the sheet. Choose one." : `"${found.business_unit.name}" is named in the sheet's title.`}
              </p>
            </Field>
          </div>

          <div className="grid gap-2">
            <p className="text-sm font-medium">Estimate sheets to load</p>
            <p className="text-xs text-muted-foreground">Each technique is a guess from the sheet's name. Check it, or pick the right one.</p>
            <SheetPicker
              sheets={sheets}
              techniques={techniques}
              onChange={(name, changes) => setSheets((current) => current.map((sheet) => (sheet.name === name ? { ...sheet, ...changes } : sheet)))}
            />
          </div>

          <ErrorNote error={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy === "creating" || unchecked.length > 0 || chosenSheets.length === 0}>
              <Upload />
              {busy === "creating" ? "Creating…" : `Create job with ${chosenSheets.length} estimate(s)`}
            </Button>
            <span role="status" className={cn("text-xs", unchecked.length ? "text-destructive" : "text-primary")}>
              {unchecked.length
                ? `${toCheck - unchecked.length} of ${toCheck} checked. Still to check: ${unchecked.join(", ")}.`
                : `All ${toCheck} values checked.`}
            </span>
          </div>
        </form>
      )}
      {!found && <ErrorNote error={error} />}
    </div>
  )
}

function CheckBox({ label, checked, onChange }) {
  return (
    <label className={cn("flex items-center gap-1.5 text-xs", checked ? "text-primary" : "font-medium text-destructive")}>
      <input
        type="checkbox"
        aria-label={`${label} checked`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-3.5 accent-primary"
      />
      {checked ? "Checked" : "Check"}
    </label>
  )
}

// Under each box: where the value came from, other sheets that disagree
// (click one to use it), or that the sheet didn't have it.
function FoundNote({ info, onUse }) {
  if (!info || info.value == null) {
    return (
      <p className="flex items-start gap-1 text-xs text-destructive">
        <CircleAlert className="mt-0.5 size-3 shrink-0" />
        Not found in the sheet. Please enter it.
      </p>
    )
  }
  return (
    <div className="grid gap-0.5 text-xs text-muted-foreground">
      <p className="flex items-start gap-1">
        <CircleCheck className="mt-0.5 size-3 shrink-0 text-primary" />
        From "{info.sheet}", cell {info.cell}
      </p>
      {info.others.map((other) => (
        <p key={`${other.sheet}-${other.value}`} className="pl-4">
          "{other.sheet}" says{" "}
          <button type="button" onClick={() => onUse(other.value)} className="font-medium text-primary underline-offset-2 hover:underline">
            {other.value}
          </button>
        </p>
      ))}
    </div>
  )
}
