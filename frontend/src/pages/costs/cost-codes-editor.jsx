import { useState } from "react"
import { Hammer, Plus, X } from "lucide-react"
import { InlineField } from "@/components/inline-field"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest } from "@/lib/api"
import { leafCodes } from "@/lib/costs/constants"
import { formatCurrency, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, LoadingNote, SuccessNote } from "./shared"

const EMPTY_CODE = { cbs: "", wbs: "", description: "", unit: "", is_labor: false, budget_qty: "", budget_mh: "", budget_cost: "" }
// Group rows by CBS level, the same colours as the cost report.
const LEVEL_COLORS = ["#f4c9c4", "#c9e7e6", "#c8d7f1", "#ecebcf", "#e7dbf3", "#f3ecf7"]
const round2 = (value) => Math.round(value * 100) / 100

// A job's cost codes (its WBS / cost breakdown), with two sets of numbers:
//   CB  the current budget, from the estimate (kept in step with it)
//   CE  the current estimate: the planned quantity × planned unit cost the
//       job team works to. It starts equal to the CB and is changed here.
// Codes with deeper CBS codes under them are groups and show the total of
// what's under them. Labor codes are the ones foremen book hours to.
export function CostCodesEditor({ job, onChanged }) {
  const codes = useApi(`/costs/cost-codes/?job=${job.id}`)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [adding, setAdding] = useState(EMPTY_CODE)
  const list = codes.data ?? []
  const leaves = new Set(leafCodes(list).map((code) => code.id))

  async function save(path, method, body) {
    setError(null)
    setMessage(null)
    try {
      const result = await apiRequest(path, { method, body })
      codes.reload()
      onChanged?.()
      return result
    } catch (problem) {
      setError(problem)
      throw problem
    }
  }
  const quietly = (promise) => promise.catch(() => {})
  const edit = (code, changes) => save(`/costs/cost-codes/${code.id}/`, "PATCH", changes)

  async function handleBuild() {
    const warning = list.length
      ? "Replace this job's cost codes with new ones built from its estimates? (Only possible while nothing is booked to them.) Planned quantities and unit costs start again from the budget."
      : "Build this job's cost codes from its estimates?"
    if (!window.confirm(warning)) return
    await quietly(save(`/costs/jobs/${job.id}/build-cost-codes/`, "POST").then((result) => setMessage(result.detail)))
  }

  async function handleAdd(event) {
    event.preventDefault()
    const body = { ...adding, job: job.id }
    for (const key of ["budget_qty", "budget_mh", "budget_cost"]) body[key] = Number(body[key]) || 0
    // The CE starts equal to the budget, like codes built from the estimate.
    body.planned_qty = body.budget_qty || (body.budget_cost ? 1 : 0)
    body.planned_unit_cost = body.planned_qty ? body.budget_cost / body.planned_qty : 0
    await quietly(save("/costs/cost-codes/", "POST", body).then(() => setAdding(EMPTY_CODE)))
  }

  // A group's numbers = the sum of the cost items under it.
  const under = (code) => list.filter((other) => leaves.has(other.id) && other.cbs.startsWith(`${code.cbs}.`))
  const sum = (items, key) => items.reduce((total, item) => total + item[key], 0)
  const leafList = list.filter((code) => leaves.has(code.id))

  const right = "text-right"
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Cost codes</CardTitle>
        <CardDescription>
          CB is the budget from the estimate. CE is the plan: set the planned quantity and unit cost the job will be run to. Tick Labor
          for the codes foremen book hours to. CBS sets the position (1, 1.2, 1.2.3); WBS is the code on daily reports.
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={handleBuild}>
            <Hammer />
            {list.length ? "Rebuild from estimates" : "Build from estimates"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ErrorNote error={error ?? codes.error} />
        <SuccessNote>{message}</SuccessNote>
        {codes.loading && !codes.data ? (
          <LoadingNote />
        ) : (
          <Table className="text-xs">
            <TableHeader>
              <TableRow className="bg-muted/60">
                <TableHead colSpan={5} />
                <TableHead colSpan={3} className="bg-sky-100 text-center text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                  CB · budget
                </TableHead>
                <TableHead colSpan={4} className="bg-emerald-100 text-center text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                  CE · planned
                </TableHead>
                <TableHead />
              </TableRow>
              <TableRow className="bg-muted/60">
                <TableHead>CBS</TableHead>
                <TableHead>WBS</TableHead>
                <TableHead className="min-w-56">Description</TableHead>
                <TableHead>UOM</TableHead>
                <TableHead>Labor</TableHead>
                <TableHead className={right}>Qty</TableHead>
                <TableHead className={right}>MH</TableHead>
                <TableHead className={right}>$</TableHead>
                <TableHead className={right}>Planned qty</TableHead>
                <TableHead className={right}>Planned $/UOM</TableHead>
                <TableHead className={right}>CE $</TableHead>
                <TableHead className={right}>CE − CB</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 && (
                <TableRow>
                  <TableCell colSpan={13} className="py-6 text-center text-muted-foreground">
                    No cost codes yet. Build them from the estimates or add them below.
                  </TableCell>
                </TableRow>
              )}
              {list.map((code, index) => {
                const isGroup = !leaves.has(code.id)
                const depth = code.cbs.split(".").length - 1
                const items = isGroup ? under(code) : [code]
                const cb = sum(items, "budget_cost")
                const ce = sum(items, "planned_cost")
                return (
                  <TableRow
                    key={code.id}
                    style={isGroup ? { backgroundColor: LEVEL_COLORS[Math.min(depth, LEVEL_COLORS.length - 1)] } : undefined}
                    className={cn(isGroup ? "font-medium text-black hover:brightness-95" : index % 2 && "bg-muted/40")}
                  >
                    <TableCell style={{ paddingLeft: `${depth * 12}px` }}>
                      <InlineField label="CBS" value={code.cbs} onSave={(cbs) => edit(code, { cbs })} className="h-8 w-24 bg-card text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="WBS" value={code.wbs} onSave={(wbs) => edit(code, { wbs })} className="h-8 w-20 bg-card text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="Description" value={code.description} onSave={(description) => edit(code, { description })} className="h-8 bg-card text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="UOM" value={code.unit} onSave={(unit) => edit(code, { unit })} className="h-8 w-16 bg-card text-xs" />
                    </TableCell>
                    <TableCell className="text-center">
                      {!isGroup && (
                        <input
                          type="checkbox"
                          aria-label={`${code.wbs} is a labor code`}
                          checked={code.is_labor}
                          onChange={(e) => quietly(edit(code, { is_labor: e.target.checked }))}
                          className="size-4 accent-primary"
                        />
                      )}
                    </TableCell>
                    {isGroup ? (
                      <>
                        <TableCell />
                        <TableCell className="text-right tabular-nums">{formatNumber(sum(items, "budget_mh"))}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCurrency(cb)}</TableCell>
                        <TableCell />
                        <TableCell />
                      </>
                    ) : (
                      <>
                        {["budget_qty", "budget_mh", "budget_cost"].map((key) => (
                          <TableCell key={key} className="bg-sky-50/60 dark:bg-sky-950/20">
                            <InlineField
                              type="number"
                              label={key.replace("_", " ")}
                              value={round2(code[key])}
                              onSave={(value) => edit(code, { [key]: value })}
                              className="ml-auto block h-8 w-24 bg-card text-xs"
                            />
                          </TableCell>
                        ))}
                        <TableCell className="bg-emerald-50/60 dark:bg-emerald-950/20">
                          <InlineField
                            type="number"
                            label="Planned quantity"
                            value={round2(code.planned_qty)}
                            onSave={(planned_qty) => edit(code, { planned_qty })}
                            className="ml-auto block h-8 w-24 bg-card text-xs"
                          />
                        </TableCell>
                        <TableCell className="bg-emerald-50/60 dark:bg-emerald-950/20">
                          <InlineField
                            type="number"
                            label="Planned unit cost"
                            value={round2(code.planned_unit_cost)}
                            onSave={(planned_unit_cost) => edit(code, { planned_unit_cost })}
                            className="ml-auto block h-8 w-24 bg-card text-xs"
                          />
                        </TableCell>
                      </>
                    )}
                    <TableCell className={cn("text-right font-medium tabular-nums", !isGroup && "bg-emerald-50/60 dark:bg-emerald-950/20")}>{formatCurrency(ce)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", ce - cb > 0.5 ? "text-red-600" : ce - cb < -0.5 && "text-primary")}>
                      {Math.abs(ce - cb) < 0.5 ? "–" : formatCurrency(ce - cb)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove ${code.wbs}`}
                        onClick={() => window.confirm(`Remove cost code ${code.wbs} ${code.description}?`) && quietly(save(`/costs/cost-codes/${code.id}/`, "DELETE"))}
                      >
                        <X />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
            {list.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={6}>
                    Job ({leafList.length} cost items, {leafList.filter((code) => code.is_labor).length} labor)
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(sum(leafList, "budget_mh"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(sum(leafList, "budget_cost"))}</TableCell>
                  <TableCell colSpan={2} />
                  <TableCell className="text-right tabular-nums">{formatCurrency(sum(leafList, "planned_cost"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(sum(leafList, "planned_cost") - sum(leafList, "budget_cost"))}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        )}

        <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/40 p-3">
          {[
            ["cbs", "CBS", "w-20", "e.g. 1.2.3", true],
            ["wbs", "WBS", "w-20", "e.g. 1050", true],
            ["description", "Description", "min-w-48 flex-1", "", true],
            ["unit", "UOM", "w-16", "", false],
            ["budget_qty", "CB qty", "w-20", "", false],
            ["budget_mh", "CB MH", "w-20", "", false],
            ["budget_cost", "CB $", "w-28", "", false],
          ].map(([key, label, width, placeholder, required]) => (
            <label key={key} className={`grid gap-1 text-[11px] font-medium text-muted-foreground ${width}`}>
              {label}
              <Input
                type={key.startsWith("budget") ? "number" : "text"}
                step="any"
                required={required}
                placeholder={placeholder}
                value={adding[key]}
                onChange={(e) => setAdding({ ...adding, [key]: e.target.value })}
                className="h-8 bg-card text-xs"
              />
            </label>
          ))}
          <label className="flex h-8 items-center gap-1.5 text-xs">
            <input type="checkbox" className="size-4 accent-primary" checked={adding.is_labor} onChange={(e) => setAdding({ ...adding, is_labor: e.target.checked })} />
            Labor
          </label>
          <Button type="submit" size="sm" variant="outline">
            <Plus />
            Add code
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
