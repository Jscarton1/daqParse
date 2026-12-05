import { useState } from "react"
import { ArrowRight, Combine, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Input } from "@/components/ui/input"
import { apiRequest } from "@/lib/api"
import { formatCurrency, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, LoadingNote } from "./shared"

// Shown when a job moves from Planning to Execution: merge common cost codes
// first? A job with several estimates has a copy of each indirect item per
// estimate (two SUPERVISION codes, two TRAVEL codes...). Merging makes one
// code of each, adding up the budget (CB) and plan (CE) costs and quantities.
// When the codes' UOMs differ, the merged UOM and quantity are typed in and
// only the costs add up.
//   onMoved()  after the job has moved to Execution
export function MergeCodesCard({ job, onMoved, onCancel }) {
  const suggestions = useApi(`/costs/jobs/${job.id}/merge-suggestions/`)
  return (
    <Card className="ring-2 ring-primary/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Combine className="size-5 text-primary" />
          Before moving to Execution: merge common cost codes?
        </CardTitle>
        <CardDescription>
          Items that appear in more than one estimate are listed below. The company's common items (trucking, supervision, fuel,
          travel…) with matching UOMs are ticked. Untick, edit, add other codes, or move on without merging.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ErrorNote error={suggestions.error} />
        {suggestions.data ? (
          <MergeEditor data={suggestions.data} job={job} onMoved={onMoved} onCancel={onCancel} />
        ) : (
          <LoadingNote>Looking for common cost codes…</LoadingNote>
        )}
      </CardContent>
    </Card>
  )
}

let nextKey = 0
const newKey = () => `group-${(nextKey += 1)}`

function MergeEditor({ data, job, onMoved, onCancel }) {
  const codeById = new Map(data.codes.map((code) => [code.id, code]))
  const [groups, setGroups] = useState(() =>
    data.groups.map((group) => ({
      key: newKey(),
      selected: group.selected,
      common: group.common,
      description: group.name,
      unit: group.same_unit ? group.codes[0].unit : "",
      quantity: "",
      codeIds: group.codes.map((code) => code.id),
    }))
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const update = (key, changes) => setGroups((current) => current.map((group) => (group.key === key ? { ...group, ...changes } : group)))
  const inSomeGroup = new Set(groups.flatMap((group) => group.codeIds))
  const chosen = groups.filter((group) => group.selected && group.codeIds.length >= 2)

  async function move(merge) {
    setBusy(true)
    setError(null)
    try {
      if (merge && chosen.length) {
        const body = {
          groups: chosen.map((group) => ({
            code_ids: group.codeIds,
            description: group.description,
            unit: group.unit,
            quantity: group.quantity === "" ? null : Number(group.quantity),
          })),
        }
        await apiRequest(`/costs/jobs/${job.id}/merge-cost-codes/`, { method: "POST", body })
      }
      await apiRequest(`/costs/jobs/${job.id}/`, { method: "PATCH", body: { phase: "execution" } })
      onMoved()
    } catch (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4">
      {groups.length === 0 && <p className="text-sm text-muted-foreground">No repeated cost codes found. Add a merge group below if you want one.</p>}
      <ul className="grid gap-3">
        {groups.map((group, index) => {
          const members = group.codeIds.map((id) => codeById.get(id)).filter(Boolean)
          const units = [...new Set(members.map((code) => code.unit.trim().toUpperCase()))]
          const sameUnit = units.length <= 1
          const others = data.codes.filter((code) => !inSomeGroup.has(code.id))
          return (
            <li
              key={group.key}
              className={cn(
                "grid gap-2 rounded-lg p-3 ring-1",
                group.selected ? "bg-primary/5 ring-primary/40" : index % 2 ? "bg-muted/40 ring-foreground/10" : "ring-foreground/10"
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={`Merge ${group.description}`}
                  checked={group.selected}
                  onChange={(e) => update(group.key, { selected: e.target.checked })}
                  className="size-4 accent-primary"
                />
                <Input
                  aria-label="Merged description"
                  value={group.description}
                  onChange={(e) => update(group.key, { description: e.target.value })}
                  className="h-8 w-64 font-medium"
                  placeholder="Merged description"
                />
                {group.common && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">Common item</span>}
                {!sameUnit && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">UOMs differ: {units.join(", ")}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {members.map((code) => (
                  <span key={code.id} className="inline-flex items-center gap-1 rounded-md bg-card py-1 pr-1 pl-2 text-xs ring-1 ring-foreground/10">
                    <span className="font-semibold tabular-nums">{code.cbs}</span>
                    <span className="max-w-48 truncate text-muted-foreground" title={code.estimate}>{code.estimate}</span>
                    <span className="tabular-nums">
                      {formatNumber(code.budget_qty, 2)} {code.unit} · {formatCurrency(code.budget_cost)}
                    </span>
                    <Button variant="ghost" size="icon-xs" className="size-5" aria-label={`Take ${code.cbs} out`} onClick={() => update(group.key, { codeIds: group.codeIds.filter((id) => id !== code.id) })}>
                      <X />
                    </Button>
                  </span>
                ))}
                <Combobox
                  aria-label="Add a cost code to this merge"
                  className="w-48"
                  options={others.map((code) => ({ value: String(code.id), label: `${code.cbs} ${code.description}`, description: `${code.unit} · ${code.estimate}` }))}
                  value=""
                  placeholder="+ Add a code"
                  searchPlaceholder="Search cost codes…"
                  emptyText="Every code is already in a merge."
                  onChange={(id) => update(group.key, { codeIds: [...group.codeIds, Number(id)] })}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {sameUnit ? (
                  <span className="text-muted-foreground">
                    Merged: {formatNumber(members.reduce((sum, code) => sum + code.budget_qty, 0), 2)} {members[0]?.unit} · CB{" "}
                    {formatCurrency(members.reduce((sum, code) => sum + code.budget_cost, 0))} · CE{" "}
                    {formatCurrency(members.reduce((sum, code) => sum + code.planned_cost, 0))}
                  </span>
                ) : (
                  <>
                    <span className="text-muted-foreground">Costs add up; enter the merged UOM and quantity:</span>
                    <Input aria-label="Merged UOM" placeholder="UOM" value={group.unit} onChange={(e) => update(group.key, { unit: e.target.value })} className="h-8 w-20" />
                    <Input
                      type="number"
                      step="any"
                      aria-label="Merged quantity"
                      placeholder="Quantity"
                      value={group.quantity}
                      onChange={(e) => update(group.key, { quantity: e.target.value })}
                      className="h-8 w-28 text-right"
                    />
                    <span className="text-muted-foreground">CB {formatCurrency(members.reduce((sum, code) => sum + code.budget_cost, 0))}</span>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>

      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setGroups([...groups, { key: newKey(), selected: true, common: false, description: "", unit: "", quantity: "", codeIds: [] }])}
        >
          <Plus />
          New merge group
        </Button>
      </div>

      <ErrorNote error={error} />
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button onClick={() => move(true)} disabled={busy || chosen.length === 0}>
          <Combine />
          Merge {chosen.length} group{chosen.length === 1 ? "" : "s"} &amp; move to execution
          <ArrowRight />
        </Button>
        <Button variant="outline" onClick={() => move(false)} disabled={busy}>
          Move without merging
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
