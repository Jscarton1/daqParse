import { useEffect, useState } from "react"
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  FileText,
  LoaderCircle,
  Upload,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/empty-state"
import { apiFetch } from "@/lib/api"
import { cn } from "@/lib/utils"
import { LinkButton } from "@/pages/costs/shared"

// Django endpoints (backend/daq/urls.py).
// Options lists the techniques, accepted file types, business units and existing projects.
const OPTIONS_ENDPOINT = "/daq/options/"
const UPLOAD_ENDPOINT = "/daq/upload/"

const FIELD_LABELS = {
  project_number: "Project number",
  technique: "Technique",
  business_unit: "Business unit",
}

// How each file's result is drawn in the "Parsed data" card.
const RESULT_STYLES = {
  saved: { icon: CircleCheck, className: "text-primary" },
  duplicate: { icon: Copy, className: "text-muted-foreground" },
  rejected: { icon: CircleAlert, className: "text-destructive" },
}

const PILE_ACTIONS = {
  added: "Added",
  merged: "Combined with earlier file",
  skipped: "Skipped",
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// "2026-07-06T15:14:55-04:00" -> "2026-07-06 15:14", the time as the rig's clock showed it.
function formatRigTime(iso) {
  return iso.slice(0, 16).replace("T", " ")
}

function plural(count, word) {
  return `${count} ${count === 1 ? word : `${word}s`}`
}

// Django sends errors as {"detail": "..."} or {"field_name": ["..."]}.
function errorMessage(body, fallback) {
  if (body?.detail) return body.detail
  const messages = Object.entries(body ?? {}).map(
    ([field, errors]) => `${FIELD_LABELS[field] ?? field}: ${[].concat(errors).join(" ")}`
  )
  return messages.length > 0 ? messages.join(" ") : fallback
}

function summarize(results) {
  const count = (status) => results.filter((result) => result.status === status).length
  const saved = count("saved")
  const duplicates = count("duplicate")
  const rejected = count("rejected")

  const parts = [`${plural(saved, "file")} saved`]
  if (duplicates) parts.push(`${plural(duplicates, "duplicate")} skipped`)
  if (rejected) parts.push(`${rejected} rejected`)
  return {
    type: saved > 0 ? "success" : "error",
    message: `${parts.join(", ")}. See the details below.`,
  }
}

export default function DaqUploadPage() {
  const [options, setOptions] = useState(null)
  const [optionsError, setOptionsError] = useState(false)
  const [projectNumber, setProjectNumber] = useState("")
  const [chosenUnit, setChosenUnit] = useState("")
  const [technique, setTechnique] = useState("")
  const [files, setFiles] = useState([])
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [status, setStatus] = useState(null)
  const [lastUpload, setLastUpload] = useState(null)

  // Load the form's choices from Django once, when the page opens.
  useEffect(() => {
    let ignore = false
    apiFetch(OPTIONS_ENDPOINT)
      .then((response) => (response.ok ? response.json() : Promise.reject(response)))
      .then((data) => {
        if (!ignore) setOptions(data)
      })
      .catch(() => {
        if (!ignore) setOptionsError(true)
      })
    return () => {
      ignore = true
    }
  }, [])

  const extensions = options?.file_formats.map((format) => format.extension) ?? []

  // A won job (Costs) or a project that already has a business unit always
  // keeps it, so typing its number fills in (and locks) the business unit.
  const typed = projectNumber.trim()
  const knownJob = options?.jobs.find((job) => job.job_number === typed)
  const knownProject = options?.projects.find((project) => project.number === typed)
  const owner = knownJob ?? (knownProject?.business_unit ? knownProject : null)
  const lockedUnit = owner ? String(owner.business_unit) : null
  const businessUnit = lockedUnit ?? chosenUnit

  // Suggestions for the project number box: won jobs, then other DAQ projects.
  const suggestions = [
    ...(options?.jobs ?? []).map((job) => ({ number: job.job_number, label: `${job.name} · ${job.business_unit_name}` })),
    ...(options?.projects ?? [])
      .filter((project) => !options.jobs.some((job) => job.job_number === project.number))
      .map((project) => ({ number: project.number, label: project.name || project.business_unit_name })),
  ]

  function addFiles(fileList) {
    const incoming = Array.from(fileList)
    const accepted = incoming.filter((file) =>
      extensions.some((extension) => file.name.toLowerCase().endsWith(extension))
    )
    const refused = incoming.filter((file) => !accepted.includes(file))

    // Skip files that are already in the list.
    setFiles((current) => {
      const isListed = (file) =>
        current.some(
          (listed) =>
            listed.name === file.name &&
            listed.size === file.size &&
            listed.lastModified === file.lastModified
        )
      return [...current, ...accepted.filter((file) => !isListed(file))]
    })

    setStatus(
      refused.length > 0
        ? {
            type: "error",
            message: `Skipped ${refused.map((file) => file.name).join(", ")}: only ${extensions.join(", ")} files can be uploaded.`,
          }
        : null
    )
  }

  function removeFile(index) {
    setFiles((current) => current.filter((_, i) => i !== index))
  }

  async function handleUpload(event) {
    event.preventDefault()
    if (!businessUnit) {
      setStatus({ type: "error", message: "Choose a business unit." })
      return
    }
    setUploading(true)
    setStatus(null)

    // FormData is how browsers send files. Django reads the text fields from
    // request.data and the files from request.FILES.getlist("files").
    const formData = new FormData()
    formData.append("project_number", projectNumber.trim())
    formData.append("technique", technique)
    formData.append("business_unit", businessUnit)
    files.forEach((file) => formData.append("files", file))

    try {
      const response = await apiFetch(UPLOAD_ENDPOINT, { method: "POST", body: formData })
      const body = await response.json().catch(() => null)

      if (response.status === 401) {
        setStatus({ type: "error", message: "Your session has expired. Log in again." })
      } else if (!response.ok) {
        setStatus({
          type: "error",
          message: errorMessage(body, `Upload failed (error ${response.status}).`),
        })
      } else {
        setLastUpload(body)
        setStatus(summarize(body.results))
        setFiles([])

        // A brand-new project number now exists (in the chosen business
        // unit), so offer it next time.
        if (!options.projects.some((project) => project.number === body.project_number)) {
          setOptions((current) => ({
            ...current,
            projects: [
              ...current.projects,
              {
                number: body.project_number,
                name: "",
                business_unit: body.business_unit,
                business_unit_name: body.business_unit_name,
              },
            ],
          }))
        }
      }
    } catch {
      setStatus({ type: "error", message: "Can't reach the server. Is Django running?" })
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Upload DAQ files</CardTitle>
          <CardDescription>
            Choose the project and technique, add one or more files, then parse them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {optionsError ? (
            <p className="flex items-center gap-2 text-sm text-destructive">
              <CircleAlert className="size-4 shrink-0" />
              Can't load the upload form. Is Django running?
            </p>
          ) : !options ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Loading…
            </p>
          ) : (
            <form onSubmit={handleUpload} className="grid gap-4">
              {options.business_units.length === 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
                  <CircleAlert className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    Every project belongs to a business unit. Add one before uploading.
                  </span>
                  <LinkButton to="/databases/business-units" size="sm">
                    Add a business unit
                  </LinkButton>
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="project-number">Project number</FieldLabel>
                  <Input
                    id="project-number"
                    list="project-numbers"
                    value={projectNumber}
                    onChange={(e) => setProjectNumber(e.target.value)}
                    placeholder="e.g. 12345"
                    autoComplete="off"
                    inputMode="numeric"
                    maxLength={6}
                    pattern="[0-9]{5,6}"
                    title="5 or 6 digits"
                    required
                  />
                  <datalist id="project-numbers">
                    {suggestions.map((item) => (
                      <option key={item.number} value={item.number}>
                        {item.label}
                      </option>
                    ))}
                  </datalist>
                  <FieldDescription>
                    {knownJob
                      ? `Job ${knownJob.job_number} · ${knownJob.name}`
                      : "The 5 or 6 digit job number. Won jobs are suggested."}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="business-unit">Business unit</FieldLabel>
                  <Combobox
                    id="business-unit"
                    options={options.business_units.map((unit) => ({ value: String(unit.id), label: unit.name }))}
                    value={businessUnit}
                    onChange={setChosenUnit}
                    disabled={Boolean(lockedUnit)}
                    placeholder="Choose a business unit"
                    searchPlaceholder="Search business units…"
                    emptyText="No business units yet."
                  />
                  <FieldDescription>
                    {lockedUnit
                      ? `${knownJob ? "Job" : "Project"} ${typed} is in ${owner.business_unit_name}.`
                      : "The Insights page filters projects by this."}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="technique">Technique</FieldLabel>
                  <select
                    id="technique"
                    value={technique}
                    onChange={(e) => setTechnique(e.target.value)}
                    required
                    className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <option value="" disabled>
                      Choose a technique
                    </option>
                    {options.techniques.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                  <FieldDescription>Applies to every file in this upload.</FieldDescription>
                </Field>
              </div>

              {/* Clicking anywhere in this box opens the file picker; files can also be dropped on it. */}
              <label
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  addFiles(e.dataTransfer.files)
                }}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors focus-within:ring-2 focus-within:ring-ring/50",
                  dragging
                    ? "border-primary bg-accent"
                    : "border-input hover:border-primary/50 hover:bg-accent/40"
                )}
              >
                <input
                  type="file"
                  multiple
                  accept={extensions.join(",")}
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(e.target.files)
                    e.target.value = ""
                  }}
                />
                <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-accent text-primary">
                  <Upload className="size-5" />
                </div>
                <p className="text-sm font-medium">
                  Drop files here, or <span className="text-primary">browse</span>
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Accepted: {options.file_formats.map((format) => format.label).join(", ")}
                </p>
              </label>

              {files.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`} className="flex items-center gap-3 px-3 py-2">
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
                      <span className="text-xs text-muted-foreground">{formatSize(file.size)}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => removeFile(index)}
                        aria-label={`Remove ${file.name}`}
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              {status && (
                <p
                  className={cn(
                    "flex items-start gap-2 text-sm",
                    status.type === "error" ? "text-destructive" : "text-primary"
                  )}
                >
                  {status.type === "error" ? (
                    <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  ) : (
                    <CircleCheck className="mt-0.5 size-4 shrink-0" />
                  )}
                  {status.message}
                </p>
              )}

              <div className="flex justify-end">
                <Button type="submit" disabled={files.length === 0 || uploading}>
                  {uploading && <LoaderCircle className="animate-spin" />}
                  {uploading ? "Parsing…" : "Parse files"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Parsed data</CardTitle>
          <CardDescription>
            {lastUpload
              ? `Project ${lastUpload.project_number} · ${lastUpload.business_unit_name} · ${lastUpload.technique_label}`
              : "Results from your most recent upload."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {lastUpload ? (
            <UploadResults results={lastUpload.results} />
          ) : (
            <EmptyState
              icon={FileText}
              title="Nothing parsed yet"
              description="Once your DAQ files are parsed, the results will appear here."
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// One row per uploaded file: what happened to it and, if it held piles, a
// table of them that opens on click.
function UploadResults({ results }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {results.map((result, index) => {
        const style = RESULT_STYLES[result.status] ?? RESULT_STYLES.rejected
        const Icon = style.icon
        return (
          <li key={`${result.file}-${index}`} className="flex items-start gap-3 px-3 py-2.5">
            <Icon className={cn("mt-0.5 size-4 shrink-0", style.className)} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="min-w-0 truncate text-sm font-medium">{result.file}</span>
                {result.format && (
                  <span className="text-xs text-muted-foreground">{result.format}</span>
                )}
              </div>
              <p
                className={cn(
                  "text-sm",
                  result.status === "rejected" ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {result.message}
              </p>
              {result.piles.length > 0 && <PileTable piles={result.piles} />}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function PileTable({ piles }) {
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-xs font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        {piles.length === 1 ? "Show pile" : `Show ${piles.length} piles`}
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-4 font-medium">Pile</th>
              <th className="py-1 pr-4 font-medium">Started</th>
              <th className="py-1 pr-4 text-right font-medium">Max depth (ft)</th>
              <th className="py-1 pr-4 text-right font-medium">Readings</th>
              <th className="py-1 font-medium">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {piles.map((pile) => (
              <tr key={`${pile.name}-${pile.started_at}`}>
                <td className="py-1 pr-4 font-medium whitespace-nowrap">{pile.name}</td>
                <td className="py-1 pr-4 whitespace-nowrap tabular-nums">
                  {formatRigTime(pile.started_at)}
                </td>
                <td className="py-1 pr-4 text-right tabular-nums">{pile.max_depth_ft ?? "–"}</td>
                <td className="py-1 pr-4 text-right tabular-nums">
                  {pile.readings.toLocaleString()}
                </td>
                <td
                  className={cn(
                    "py-1 whitespace-nowrap",
                    pile.action === "skipped" && "text-muted-foreground"
                  )}
                >
                  {PILE_ACTIONS[pile.action] ?? pile.action}
                  {pile.reason && `: ${pile.reason}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
