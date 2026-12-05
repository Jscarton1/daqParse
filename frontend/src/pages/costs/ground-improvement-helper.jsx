import { Fragment, useState } from "react"
import { Calculator, ChevronRight, Copy, FilePlus2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { apiRequest } from "@/lib/api"
import { formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, LoadingNote } from "./shared"

const PATHS = { soil_mixing: "/costs/helpers/soil-mixing/", jet_grouting: "/costs/helpers/jet-grouting/" }

// Result groups shown open at first; the detailed ones start folded.
const OPEN_RESULTS = new Set([
  "Solved for", "Quantity of work", "Production", "Material quantities", "Materials for drilling",
  "Materials for jetting", "Excess soil and soilcrete", "Estimated waste",
])

// The soil mixing and jet grout worksheets (the company's HBI soil mixing
// workbook and jet grout workbook), one column per column type like the
// spreadsheets. Run it to get quantities, production shifts, materials and
// waste; then create an estimate from the totals: materials, production
// crew-days, rig and plant days, spoils, plus the indirects of the ground
// improvement template sized to the shifts. The estimate is edited in the
// sheet afterwards like any other.
//   method     "soil_mixing" | "jet_grouting"
//   onCreated  after the estimate is created
export function GroundImprovementHelper({ job, method, title: initialTitle = "", onCreated, onClose }) {
  const definitions = useApi("/costs/helpers/")
  const definition = definitions.data?.[method]
  return (
    <Card className="ring-2 ring-primary/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Calculator className="size-5 text-primary" />
          {definition?.title ?? "Calculator"}
        </CardTitle>
        <CardDescription>
          {definition ? `${definition.source}. ` : ""}One column per column type, like the spreadsheet. Calculate, check the quantities
          and shifts, then create the estimate; its indirects (mobilization, supervision, travel…) come from the ground improvement
          template and can be changed in the sheet afterwards.
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" aria-label="Close the calculator" onClick={onClose}>
            <X />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ErrorNote error={definitions.error} />
        {definition ? (
          <Worksheet job={job} method={method} definition={definition} initialTitle={initialTitle} onCreated={onCreated} />
        ) : (
          <LoadingNote />
        )}
      </CardContent>
    </Card>
  )
}

// A new column type: the defaults (constants like specific gravities), or a copy of `from`.
function newColumn(definition, from) {
  if (from) return { ...from, name: "" }
  return Object.fromEntries(definition.fields.map((field) => [field.key, field.default == null ? "" : String(field.default)]))
}

function Worksheet({ job, method, definition, initialTitle, onCreated }) {
  const isSoilMixing = method === "soil_mixing"
  const [options, setOptions] = useState(() =>
    isSoilMixing ? { axis: "single_axis", solve_for: "grout_rate" } : { method: definition.methods[1] }
  )
  const [columns, setColumns] = useState(() => [newColumn(definition)])
  const [prices, setPrices] = useState({})
  const [title, setTitle] = useState(initialTitle || (isSoilMixing ? "Soil mixing" : "Jet grouting"))
  const [results, setResults] = useState(null)
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [folded, setFolded] = useState(() => new Set()) // input groups folded away

  const solve = isSoilMixing ? definition.solve_for.find((mode) => mode.value === options.solve_for) : null
  const needed = new Set([
    ...definition.required,
    ...(solve?.inputs ?? []),
    ...(isSoilMixing && options.axis === "dual_axis" ? ["spacing"] : []),
  ])
  if (solve) needed.delete(solve.solved)
  const isSolved = (key) => solve?.solved === key
  const dualOnly = (key) => isSoilMixing && key === "spacing" && options.axis !== "dual_axis"

  const changed = (update) => {
    update()
    if (results) setStale(true)
  }
  const setCell = (index, key, value) =>
    changed(() => setColumns((current) => current.map((column, i) => (i === index ? { ...column, [key]: value } : column))))
  const body = () => ({ options, columns })

  async function handleRun(event) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      setResults(await apiRequest(PATHS[method], { method: "POST", body: body() }))
      setStale(false)
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(false)
    }
  }

  async function handleCreate() {
    setBusy(true)
    setError(null)
    try {
      await apiRequest("/costs/estimates/from-helper/", { method: "POST", body: { ...body(), job: job.id, title, method, prices } })
      onCreated()
    } catch (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  const groups = Object.entries(definition.groups)
  const label = isSoilMixing ? "Soil mix column" : "Jet grout column"
  return (
    <div className="grid gap-5">
      <form onSubmit={handleRun} className="grid gap-4">
        <div className="flex flex-wrap gap-6">
          {isSoilMixing ? (
            <>
              <RadioRow legend="Number of axis" name="axis" options={definition.axes} value={options.axis} onChange={(axis) => changed(() => setOptions({ ...options, axis }))} />
              <RadioRow
                legend="Solve for"
                name="solve-for"
                options={definition.solve_for}
                value={options.solve_for}
                onChange={(solve_for) => changed(() => setOptions({ ...options, solve_for }))}
              />
            </>
          ) : (
            <RadioRow
              legend="Jet grout method"
              name="jet-method"
              options={definition.methods.map((value) => ({ value, label: value }))}
              value={options.method}
              onChange={(value) => changed(() => setOptions({ ...options, method: value }))}
            />
          )}
        </div>

        <div className="max-h-[70vh] overflow-auto rounded-lg ring-1 ring-foreground/15">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="sticky left-0 z-30 min-w-72 border-b border-border bg-[color-mix(in_oklab,var(--primary)_14%,var(--card))] px-3 py-2 text-left text-xs font-semibold">
                  Parameter
                </th>
                {columns.map((column, index) => (
                  <th key={index} className="min-w-36 border-b border-l border-border bg-[color-mix(in_oklab,var(--primary)_14%,var(--card))] px-2 py-1.5 text-left align-bottom">
                    <div className="flex items-center gap-1">
                      <span className="flex-1 text-xs font-semibold text-muted-foreground">Type {index + 1}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove type ${index + 1}`}
                        disabled={columns.length === 1}
                        onClick={() => changed(() => setColumns(columns.filter((_, i) => i !== index)))}
                      >
                        <X />
                      </Button>
                    </div>
                  </th>
                ))}
                <th className="border-b border-l border-border bg-[color-mix(in_oklab,var(--primary)_14%,var(--card))] px-2 py-1.5 text-left align-bottom">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={columns.length >= definition.max_types}
                    onClick={() => changed(() => setColumns([...columns, newColumn(definition, columns.at(-1))]))}
                    title="Adds a column type with the last column's values"
                  >
                    <Plus />
                    Column type
                  </Button>
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([group, groupLabel]) => {
                const isFolded = folded.has(group)
                const fields = definition.fields.filter((field) => field.group === group)
                return (
                  <Fragment key={group}>
                    <tr>
                      <td colSpan={columns.length + 2} className="sticky left-0 border-b border-border bg-primary/12 p-0">
                        <button
                          type="button"
                          className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-semibold tracking-wide uppercase"
                          onClick={() => setFolded((current) => toggled(current, group))}
                          aria-expanded={!isFolded}
                        >
                          <ChevronRight className={cn("size-3.5 transition-transform", !isFolded && "rotate-90")} />
                          {groupLabel}
                          <span className="font-normal tracking-normal text-muted-foreground normal-case">
                            ({fields.filter((field) => needed.has(field.key)).length} required)
                          </span>
                        </button>
                      </td>
                    </tr>
                    {!isFolded &&
                      fields.map((field, row) => {
                        const required = needed.has(field.key)
                        const off = isSolved(field.key) || dualOnly(field.key)
                        const stripe = row % 2 ? "bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))]" : "bg-card"
                        return (
                          <tr key={field.key} className={cn(off && "opacity-50")}>
                            <td className={cn("sticky left-0 z-10 border-b border-border px-3 py-1", stripe)}>
                              <span className={cn("text-xs", required && "font-semibold")}>
                                {field.label}
                                {required && <span className="text-primary"> *</span>}
                              </span>
                              <span className="ml-1.5 text-[11px] text-muted-foreground">
                                {isSolved(field.key) ? "calculated" : dualOnly(field.key) ? "dual axis only" : field.unit}
                              </span>
                            </td>
                            {columns.map((column, index) => (
                              <td key={index} className={cn("border-b border-l border-border px-1.5 py-1", stripe)}>
                                <Cell
                                  field={field}
                                  value={column[field.key] ?? ""}
                                  disabled={off}
                                  required={required}
                                  label={`${field.label}, type ${index + 1}`}
                                  placeholder={field.key === "name" ? `${label} ${index + 1}` : ""}
                                  onChange={(value) => setCell(index, field.key, value)}
                                />
                              </td>
                            ))}
                            <td className={cn("border-b border-l border-border", stripe)} />
                          </tr>
                        )
                      })}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy}>
            <Calculator />
            {busy && !results ? "Calculating…" : results ? "Calculate again" : "Calculate"}
          </Button>
          <span className="text-xs text-muted-foreground">
            <span className="font-semibold text-primary">*</span> required. A blank specific gravity, ratio or factor uses its standard value (as
            filled in for a new column). “+ Column type” copies the last column.
          </span>
        </div>
      </form>

      <ErrorNote error={error} />

      {results && (
        <>
          <Results results={results} stale={stale} />
          <div className="grid gap-3 border-t border-border pt-4">
            <p className="text-sm font-medium">Prices for the estimate (optional; blank lines can be priced in the sheet later)</p>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-5">
              {definition.prices.map((price) => {
                const id = `price-${method}-${price.key}`
                return (
                  <div key={price.key} className="grid gap-1">
                    <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-xs">
                      <span>{price.label}</span>
                      <span className="shrink-0 text-muted-foreground">{price.unit}</span>
                    </label>
                    <Input
                      id={id}
                      inputMode="decimal"
                      value={prices[price.key] ?? ""}
                      onChange={(e) => setPrices((current) => ({ ...current, [price.key]: e.target.value }))}
                      className="h-8 text-right tabular-nums"
                    />
                  </div>
                )
              })}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid w-72 gap-1">
                <label htmlFor={`helper-title-${method}`} className="text-xs">
                  Estimate title
                </label>
                <Input id={`helper-title-${method}`} value={title} onChange={(e) => setTitle(e.target.value)} className="h-8" />
              </div>
              <Button onClick={handleCreate} disabled={busy || !title.trim()}>
                <FilePlus2 />
                Create estimate from these results
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function toggled(set, key) {
  const next = new Set(set)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

function Cell({ field, value, disabled, required, label, placeholder, onChange }) {
  const base = cn("h-8 w-full min-w-28 bg-card text-sm", required && !disabled && "border-primary/50")
  if (Array.isArray(field.kind)) {
    return (
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(base, "rounded-lg border border-input px-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50")}
      >
        {field.kind.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    )
  }
  return (
    <Input
      aria-label={label}
      inputMode={field.kind === "number" ? "decimal" : undefined}
      value={disabled ? "" : value}
      placeholder={disabled ? "—" : placeholder}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={cn(base, field.kind === "number" && "text-right tabular-nums")}
    />
  )
}

function RadioRow({ legend, name, options, value, onChange }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-xs font-semibold text-muted-foreground uppercase">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "cursor-pointer rounded-md px-3 py-1.5 text-sm ring-1 ring-foreground/15 has-focus-visible:ring-2 has-focus-visible:ring-ring",
              value === option.value ? "bg-primary text-primary-foreground ring-primary" : "bg-card hover:bg-muted"
            )}
          >
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="sr-only" />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const show = (value) => {
  if (value == null) return "–"
  if (typeof value !== "number") return String(value)
  const size = Math.abs(value)
  return formatNumber(value, size >= 1000 ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : 3)
}

// The results table: a column per type plus the total where values add up.
function Results({ results, stale }) {
  const [open, setOpen] = useState(() => new Set([...new Set(results.rows.map((row) => row.group))].filter((group) => OPEN_RESULTS.has(group))))
  const groups = [...new Set(results.rows.map((row) => row.group))]
  const hasTotals = results.types.length > 1 || results.rows.some((row) => row.total != null)

  async function copyTable() {
    const lines = [["Group", "Result", "Unit", ...results.types, "Total"].join("\t")]
    for (const row of results.rows) {
      lines.push([row.group, row.label, row.unit, ...row.values.map((value) => value ?? ""), row.total ?? ""].join("\t"))
    }
    await navigator.clipboard?.writeText(lines.join("\n"))
  }

  return (
    <div className={cn("grid gap-2", stale && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-medium">Results</p>
        {stale && <span className="text-xs text-amber-700 dark:text-amber-300">Inputs changed: calculate again to update (the estimate always uses the current inputs)</span>}
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={copyTable}>
          <Copy />
          Copy table (paste into Excel)
        </Button>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-lg ring-1 ring-foreground/15">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0 z-20">
            <tr className="bg-[color-mix(in_oklab,var(--primary)_14%,var(--card))]">
              <th className="sticky left-0 z-30 min-w-72 border-b border-border bg-[color-mix(in_oklab,var(--primary)_14%,var(--card))] px-3 py-2 text-left font-semibold">
                Result
              </th>
              {results.types.map((type, index) => (
                <th key={index} className="min-w-28 border-b border-l border-border px-3 py-2 text-right font-semibold">
                  {type}
                </th>
              ))}
              {hasTotals && <th className="min-w-28 border-b border-l border-border bg-emerald-100/70 px-3 py-2 text-right font-semibold dark:bg-emerald-950/50">Total</th>}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const isOpen = open.has(group)
              const rows = results.rows.filter((row) => row.group === group)
              return (
                <Fragment key={group}>
                  <tr>
                    <td colSpan={results.types.length + 2} className="sticky left-0 border-b border-border bg-primary/12 p-0">
                      <button
                        type="button"
                        className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left font-semibold tracking-wide uppercase"
                        onClick={() => setOpen((current) => toggled(current, group))}
                        aria-expanded={isOpen}
                      >
                        <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
                        {group}
                      </button>
                    </td>
                  </tr>
                  {isOpen &&
                    rows.map((row, index) => {
                      const stripe = index % 2 ? "bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))]" : "bg-card"
                      return (
                        <tr key={row.key}>
                          <td className={cn("sticky left-0 z-10 border-b border-border px-3 py-1", stripe)}>
                            {row.label}
                            {row.unit && <span className="ml-1.5 text-muted-foreground">{row.unit}</span>}
                          </td>
                          {row.values.map((value, i) => (
                            <td key={i} className={cn("border-b border-l border-border px-3 py-1 text-right tabular-nums", stripe)}>
                              {show(value)}
                            </td>
                          ))}
                          {hasTotals && (
                            <td className="border-b border-l border-border bg-emerald-50/80 px-3 py-1 text-right font-semibold tabular-nums dark:bg-emerald-950/30">
                              {row.total == null ? "" : show(row.total)}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
