import { useState } from "react"
import { ChevronRight, CircleAlert, CircleCheck, Download, Plus, Upload, X } from "lucide-react"
import { InlineField } from "@/components/inline-field"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { apiRequest, downloadFile } from "@/lib/api"
import { jobNumber, leafCodes } from "@/lib/costs/constants"
import { formatDate, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, LoadingNote, SuccessNote } from "./shared"

// Labor components: the individual piles (or other pieces) that make up a
// labor code's quantity, e.g. INSTALLATION 1,954 EA = P-1 ... P-1954. Each
// code shows whether its components add up to its planned quantity.
// Fill them in here, or download the Excel template, fill it and import it.
//   version  changes when the cost codes change elsewhere on the page
export function LaborComponents({ job, version }) {
  const codes = useApi(`/costs/cost-codes/?job=${job.id}&v=${version}`)
  const components = useApi(`/costs/cost-code-components/?job=${job.id}`)
  const [open, setOpen] = useState(null) // the code whose components are shown
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)

  const labor = leafCodes(codes.data ?? []).filter((code) => code.is_labor)
  const byCode = new Map()
  for (const component of components.data ?? []) {
    if (!byCode.has(component.cost_code)) byCode.set(component.cost_code, [])
    byCode.get(component.cost_code).push(component)
  }

  async function save(path, method, body) {
    setError(null)
    setMessage(null)
    try {
      await apiRequest(path, { method, body })
      components.reload()
      codes.reload()
    } catch (problem) {
      setError(problem)
      throw problem
    }
  }

  async function handleImport(file) {
    if (!file) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const result = await apiRequest(`/costs/jobs/${job.id}/components-import/`, { method: "POST", formData })
      setMessage(result.detail)
      components.reload()
      codes.reload()
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(false)
    }
  }

  async function handleDownload() {
    setError(null)
    try {
      await downloadFile(`/costs/jobs/${job.id}/components-template/`, `${jobNumber(job)} Labor Components.xlsx`)
    } catch (problem) {
      setError(problem)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Labor components</CardTitle>
        <CardDescription>
          The individual piles (or other pieces) of each labor code. Their quantities should add up to the code's planned quantity.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={!labor.length}>
            <Download />
            Download Excel template
          </Button>
          <label className={cn("inline-flex", (!labor.length || busy) && "pointer-events-none opacity-50")}>
            <input
              type="file"
              accept=".xlsx"
              className="sr-only"
              onChange={(event) => {
                handleImport(event.target.files[0])
                event.target.value = ""
              }}
            />
            <span className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted">
              <Upload className="size-3.5" />
              {busy ? "Importing…" : "Import from Excel"}
            </span>
          </label>
          <span className="text-xs text-muted-foreground">Importing replaces the components of every code listed in the file.</span>
        </div>
        <ErrorNote error={error ?? codes.error ?? components.error} />
        <SuccessNote>{message}</SuccessNote>

        {!codes.data || !components.data ? (
          <LoadingNote />
        ) : labor.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No labor codes yet. Tick Labor on the cost codes above.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg ring-1 ring-foreground/10">
            {labor.map((code, index) => {
              const items = byCode.get(code.id) ?? []
              const total = items.reduce((sum, item) => sum + item.quantity, 0)
              const done = items.filter((item) => item.completed_report).length
              const difference = total - code.planned_qty
              const isOpen = open === code.id
              return (
                <li key={code.id} className={cn(index % 2 && "bg-muted/30")}>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : code.id)}
                    aria-expanded={isOpen}
                    className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <ChevronRight className={cn("size-4 shrink-0 transition-transform", isOpen && "rotate-90")} />
                    <span className="w-14 font-semibold tabular-nums">{code.wbs}</span>
                    <span className="min-w-48 flex-1 truncate">{code.description || "(no description)"}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {items.length} component{items.length === 1 ? "" : "s"} · {formatNumber(total, 2)} of {formatNumber(code.planned_qty, 2)} {code.unit}
                      {items.length > 0 && ` · ${done} completed`}
                    </span>
                    {items.length === 0 ? (
                      <span className="text-xs text-muted-foreground">None yet</span>
                    ) : Math.abs(difference) < 0.005 ? (
                      <span className="flex items-center gap-1 text-xs text-primary">
                        <CircleCheck className="size-3.5" /> Adds up
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-xs text-destructive">
                        <CircleAlert className="size-3.5" />
                        {formatNumber(Math.abs(difference), 2)} {code.unit} {difference < 0 ? "short" : "over"}
                      </span>
                    )}
                  </button>
                  {isOpen && <ComponentList code={code} items={items} save={save} />}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function ComponentList({ code, items, save }) {
  const [adding, setAdding] = useState({ name: "", quantity: "", note: "" })
  const quietly = (promise) => promise.catch(() => {})

  async function handleAdd(event) {
    event.preventDefault()
    await quietly(
      save("/costs/cost-code-components/", "POST", {
        cost_code: code.id,
        name: adding.name.trim(),
        quantity: Number(adding.quantity) || 0,
        note: adding.note,
        order: items.length,
      }).then(() => setAdding({ name: "", quantity: "", note: "" }))
    )
  }

  return (
    <div className="grid gap-2 border-t border-border bg-card px-3 py-3 pl-10">
      {items.length > 0 && (
        <table className="w-full max-w-3xl text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-medium">Component</th>
              <th className="py-1 text-right font-medium">Quantity ({code.unit})</th>
              <th className="py-1 pl-3 text-left font-medium">Note</th>
              <th className="py-1 pl-3 text-left font-medium">Completed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.id} className={cn(index % 2 && "bg-muted/40")}>
                <td className="py-1 pr-2">
                  <InlineField label="Component" value={item.name} onSave={(name) => save(`/costs/cost-code-components/${item.id}/`, "PATCH", { name })} className="h-8 w-40 text-xs" />
                </td>
                <td className="py-1">
                  <InlineField type="number" label="Quantity" value={item.quantity} onSave={(quantity) => save(`/costs/cost-code-components/${item.id}/`, "PATCH", { quantity })} className="ml-auto block h-8 w-28 text-xs" />
                </td>
                <td className="py-1 pl-3">
                  <InlineField label="Note" value={item.note} onSave={(note) => save(`/costs/cost-code-components/${item.id}/`, "PATCH", { note })} className="h-8 text-xs" />
                </td>
                <td className="py-1 pl-3 whitespace-nowrap">
                  {item.completed_on ? (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-primary">Done {formatDate(item.completed_on)}</span>
                  ) : (
                    <span className="text-muted-foreground">Not yet</span>
                  )}
                </td>
                <td className="w-8">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${item.name}`}
                    disabled={Boolean(item.completed_report)}
                    title={item.completed_report ? "Completed on a daily report; take it off that report first." : undefined}
                    onClick={() => quietly(save(`/costs/cost-code-components/${item.id}/`, "DELETE"))}
                  >
                    <X />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2">
        <Input required aria-label="New component" placeholder="e.g. P-101" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} className="h-8 w-40 text-xs" />
        <Input type="number" step="any" aria-label="Quantity" placeholder={`Qty (${code.unit})`} value={adding.quantity} onChange={(e) => setAdding({ ...adding, quantity: e.target.value })} className="h-8 w-28 text-right text-xs" />
        <Input aria-label="Note" placeholder="Note" value={adding.note} onChange={(e) => setAdding({ ...adding, note: e.target.value })} className="h-8 w-56 text-xs" />
        <Button type="submit" size="sm" variant="outline">
          <Plus />
          Add component
        </Button>
      </form>
    </div>
  )
}
