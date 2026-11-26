import { useState } from "react"
import { CircleCheck, LoaderCircle, Plus, Trash2, TriangleAlert, X } from "lucide-react"
import { InlineField } from "@/components/inline-field"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest } from "@/lib/api"
import { RATE_BASES } from "@/lib/costs/constants"
import { parseNumber } from "@/lib/costs/estimate-math"
import { formatCurrency } from "@/lib/format"
import { EstimateSheet } from "./estimate-sheet"
import { ErrorNote } from "./shared"

// One estimate of a job: its settings, its lines as an editable spreadsheet,
// company equipment and the crew.
//
// The page works out lines, settings and totals with any unsaved changes
// included (see JobEstimates), so everything here updates as you type:
//   lines, settings, totals   what to show
//   onEditLine(id, changes)   change a line (shown at once, saved in the background)
//   onEditSettings(changes)   change the mark-up, tax, margin or bond
//   onStructureChanged()      reload after adding or removing lines / equipment
//   saving, saveError         this estimate's background saves
export function EstimateCard({
  estimate,
  lines,
  settings,
  totals,
  equipmentList,
  onEditLine,
  onEditSettings,
  onStructureChanged,
  saving,
  saveError,
}) {
  const [error, setError] = useState(null)

  // Sends a change that adds or removes something, then reloads. Errors show on the card.
  async function save(path, method, body) {
    setError(null)
    try {
      const result = await apiRequest(path, { method, body })
      onStructureChanged()
      return result
    } catch (problem) {
      setError(problem)
      throw problem
    }
  }
  const quietly = (promise) => promise.catch(() => {}) // the error is already on the card

  async function handleDelete() {
    if (!window.confirm(`Delete the estimate "${estimate.title}" and all its lines?`)) return
    await quietly(save(`/costs/estimates/${estimate.id}/`, "DELETE"))
  }

  // A blank line at the end of a section, ready to be typed into.
  function addLine(section) {
    const order = Math.max(0, ...lines.map((line) => line.order)) + 1
    return save("/costs/estimate-lines/", "POST", { estimate: estimate.id, section, order, description: "" }).catch(() => null)
  }

  function deleteLine(line) {
    const name = line.description ? `"${line.description}"` : "this blank line"
    if (window.confirm(`Delete ${name}?`)) quietly(save(`/costs/estimate-lines/${line.id}/`, "DELETE"))
  }

  function renameSection(from, to) {
    for (const line of lines) if ((line.section || "") === from) onEditLine(line.id, { section: to })
  }

  const sheetBid = estimate.sheet_totals?.total_bid
  const matchesSheet = sheetBid != null && Math.abs(sheetBid - totals.total_bid) < 1

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>{estimate.title}</CardTitle>
        <CardDescription>
          {estimate.technique_label} · {estimate.template_label}
          {estimate.source_sheet && ` · from sheet "${estimate.source_sheet}"`}
        </CardDescription>
        <CardAction className="flex items-center gap-3">
          <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground print:hidden">
            {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <CircleCheck className="size-3.5 text-primary" />}
            {saving ? "Saving…" : "All changes saved"}
          </span>
          <Button variant="ghost" size="sm" onClick={handleDelete} className="print:hidden">
            <Trash2 />
            Delete
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-5">
        <ErrorNote error={error} />

        <div className="flex flex-wrap items-end gap-4">
          <SettingInput label="Labor mark-up %" value={settings.labor_markup * 100} onChange={(value) => onEditSettings({ labor_markup: value / 100 })} />
          <SettingInput label="Sales tax %" value={settings.sales_tax_pct} onChange={(sales_tax_pct) => onEditSettings({ sales_tax_pct })} />
          <SettingInput label="Margin %" value={settings.margin_pct} onChange={(margin_pct) => onEditSettings({ margin_pct })} />
          <SettingInput label="Bond %" value={settings.bond_pct} onChange={(bond_pct) => onEditSettings({ bond_pct })} />
        </div>
        <JobQuantities items={settings.job_quantities} onSave={(job_quantities) => onEditSettings({ job_quantities })} />

        {estimate.import_warnings.length > 0 && (
          <details className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <summary className="flex cursor-pointer items-center gap-2 font-medium">
              <TriangleAlert className="size-4 text-destructive" />
              {estimate.import_warnings.length} note(s) from the import
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-6 text-xs text-muted-foreground">
              {estimate.import_warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </details>
        )}

        <EstimateSheet
          lines={lines}
          totals={totals}
          settings={settings}
          onEdit={onEditLine}
          onAddLine={addLine}
          onDeleteLine={deleteLine}
          onRenameSection={renameSection}
        />
        <ErrorNote error={saveError && `Not saved: ${saveError.message} The cell went back to its saved value.`} />

        {sheetBid != null && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            {matchesSheet ? <CircleCheck className="size-3.5 text-primary" /> : <TriangleAlert className="size-3.5 text-destructive" />}
            {matchesSheet
              ? `Matches the spreadsheet's total bid of ${formatCurrency(sheetBid)}.`
              : `The spreadsheet's total bid was ${formatCurrency(sheetBid)}; it has changed by ${formatCurrency(totals.total_bid - sheetBid)} since loading.`}
          </p>
        )}

        <CompanyEquipment estimate={estimate} equipmentList={equipmentList} save={save} quietly={quietly} />

        {estimate.crew.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Crew ({estimate.crew.length} positions)</summary>
            <Table className="mt-2 text-xs">
              <TableHeader>
                <TableRow>
                  <TableHead>Position</TableHead>
                  <TableHead className="text-right">Wage</TableHead>
                  <TableHead className="text-right">Reg hrs</TableHead>
                  <TableHead className="text-right">OT hrs</TableHead>
                  <TableHead className="text-right">Daily cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {estimate.crew.map((member, index) => (
                  <TableRow key={index}>
                    <TableCell>{member.position}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(member.wage)}</TableCell>
                    <TableCell className="text-right tabular-nums">{member.reg_hours}</TableCell>
                    <TableCell className="text-right tabular-nums">{member.ot_hours}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(member.daily_cost)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

// A percentage box that changes the totals as you type. It keeps its own text
// so "12." can be typed on the way to "12.5".
function SettingInput({ label, value, onChange }) {
  const [text, setText] = useState(String(Math.round(value * 1000) / 1000))
  const id = `setting-${label.toLowerCase().replace(/\W+/g, "-")}`
  return (
    <div className="grid w-28 gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          const number = parseNumber(event.target.value)
          if (number !== null && number >= 0) onChange(number)
        }}
        className="text-right tabular-nums"
      />
    </div>
  )
}

// The bid's main quantities: read from the sheet's JOB QUANTITIES block, or
// typed here for a bid built by hand. The dashboard's unit price comparison
// divides the bid by them ($ per LF, per CY...). Saved when you leave a box.
function JobQuantities({ items, onSave }) {
  const [rows, setRows] = useState(() => items.map((item) => ({ ...item, quantity: String(item.quantity) })))

  function save(next) {
    const filled = next.filter((row) => row.unit.trim() || row.label.trim() || row.quantity !== "")
    onSave(filled.map((row) => ({ quantity: parseNumber(row.quantity) ?? 0, unit: row.unit.trim(), label: row.label.trim() })))
  }
  // Read the box that was left: it's always current, even mid-redraw.
  const withValue = (index, field, value) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row))
  const box = (index, field, props) => ({
    value: rows[index][field],
    onChange: (event) => setRows(withValue(index, field, event.target.value)),
    onBlur: (event) => save(withValue(index, field, event.target.value)),
    ...props,
  })

  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">Job quantities</span>
      <div className="flex flex-wrap items-center gap-2">
        {rows.length === 0 && <span className="text-xs text-muted-foreground">None yet. Add the bid's main quantities, e.g. 12,000 LF of pile.</span>}
        {rows.map((row, index) => (
          <div key={index} className="flex items-center gap-1 rounded-md bg-muted p-1">
            <Input {...box(index, "quantity", { "aria-label": "Quantity", inputMode: "decimal", placeholder: "Qty", className: "h-7 w-24 text-right text-xs tabular-nums" })} />
            <Input {...box(index, "unit", { "aria-label": "Unit", placeholder: "LF", className: "h-7 w-20 text-xs" })} />
            <Input {...box(index, "label", { "aria-label": "Description", placeholder: "What, e.g. ACIP PILES", className: "h-7 w-36 text-xs" })} />
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove ${row.quantity} ${row.unit}`}
              onClick={() => {
                const next = rows.filter((_, i) => i !== index)
                setRows(next)
                save(next)
              }}
            >
              <X />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="xs" onClick={() => setRows([...rows, { quantity: "", unit: "", label: "" }])} className="print:hidden">
          <Plus />
          Quantity
        </Button>
      </div>
    </div>
  )
}

function MiniField({ label, className, children }) {
  return (
    <label className={`grid gap-1 text-[11px] font-medium text-muted-foreground ${className ?? ""}`}>
      {label}
      {children}
    </label>
  )
}

// Company equipment priced into the estimate, picked from the equipment database.
function CompanyEquipment({ estimate, equipmentList, save, quietly }) {
  const [adding, setAdding] = useState({ equipment: "", count: 1, duration: "", rate_basis: "week" })
  const items = estimate.equipment_items
  const edit = (item, changes) => save(`/costs/estimate-equipment/${item.id}/`, "PATCH", changes)

  async function handleAdd(event) {
    event.preventDefault()
    if (!adding.equipment) return
    await quietly(
      save("/costs/estimate-equipment/", "POST", {
        estimate: estimate.id,
        equipment: Number(adding.equipment),
        count: Number(adding.count) || 1,
        duration: Number(adding.duration) || 0,
        rate_basis: adding.rate_basis,
      }).then(() => setAdding({ equipment: "", count: 1, duration: "", rate_basis: adding.rate_basis }))
    )
  }

  const options = equipmentList.map((item) => ({
    value: String(item.id),
    label: `${item.unit_number} · ${item.description}`,
    description: RATE_BASES.map((basis) => `${formatCurrency(item[basis.rateKey])}/${basis.label.toLowerCase()}`).join("  "),
  }))

  return (
    <div className="grid gap-3">
      <div>
        <h3 className="font-heading text-sm font-bold">Company equipment</h3>
        <p className="text-xs text-muted-foreground">Units from the equipment database, priced at their day, week or month rate.</p>
      </div>
      {items.length > 0 && (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead>Unit</TableHead>
              <TableHead className="text-right">Count</TableHead>
              <TableHead className="text-right">Duration</TableHead>
              <TableHead>Per</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead>
                <span className="sr-only">Remove</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <span className="font-medium">{item.equipment_detail.unit_number}</span> {item.equipment_detail.description}
                </TableCell>
                <TableCell>
                  <InlineField type="number" label="Count" value={item.count} onSave={(count) => edit(item, { count })} className="ml-auto block h-7 w-20 text-xs" />
                </TableCell>
                <TableCell>
                  <InlineField type="number" label="Duration" value={item.duration} onSave={(duration) => edit(item, { duration })} className="ml-auto block h-7 w-20 text-xs" />
                </TableCell>
                <TableCell>
                  <NativeSelect
                    aria-label="Rate basis"
                    className="h-7 w-24 text-xs"
                    value={item.rate_basis}
                    onChange={(e) => quietly(edit(item, { rate_basis: e.target.value }))}
                  >
                    {RATE_BASES.map((basis) => (
                      <option key={basis.value} value={basis.value}>
                        {basis.label}
                      </option>
                    ))}
                  </NativeSelect>
                </TableCell>
                <TableCell>
                  <InlineField type="number" label="Rate" value={item.rate} onSave={(rate) => edit(item, { rate })} className="ml-auto block h-7 w-24 text-xs" />
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatCurrency(item.cost)}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="icon-xs" aria-label="Remove equipment" onClick={() => quietly(save(`/costs/estimate-equipment/${item.id}/`, "DELETE"))}>
                    <X />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/40 p-3 print:hidden">
        <MiniField label="Equipment" className="min-w-64 flex-1">
          <Combobox
            aria-label="Equipment"
            options={options}
            value={adding.equipment}
            onChange={(equipment) => setAdding({ ...adding, equipment })}
            placeholder={equipmentList.length ? "Search unit # or description" : "The equipment database is empty"}
            searchPlaceholder="e.g. BL-12 or skid steer"
          />
        </MiniField>
        <MiniField label="Count" className="w-16">
          <Input type="number" min="0" step="any" value={adding.count} onChange={(e) => setAdding({ ...adding, count: e.target.value })} className="h-7 text-xs" />
        </MiniField>
        <MiniField label="Duration" className="w-20">
          <Input type="number" min="0" step="any" value={adding.duration} onChange={(e) => setAdding({ ...adding, duration: e.target.value })} className="h-7 text-xs" />
        </MiniField>
        <MiniField label="Per" className="w-24">
          <NativeSelect value={adding.rate_basis} onChange={(e) => setAdding({ ...adding, rate_basis: e.target.value })} className="h-7 text-xs">
            {RATE_BASES.map((basis) => (
              <option key={basis.value} value={basis.value}>
                {basis.label}
              </option>
            ))}
          </NativeSelect>
        </MiniField>
        <Button type="submit" size="sm" variant="outline" disabled={!adding.equipment}>
          <Plus />
          Add equipment
        </Button>
      </form>
    </div>
  )
}
