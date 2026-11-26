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

const EMPTY_CODE = { cbs: "", wbs: "", description: "", unit: "", acct_code: "", budget_qty: "", budget_mh: "", budget_cost: "" }

// A job's cost codes (its WBS / cost breakdown). Codes with deeper CBS codes
// under them are groups and show the total of what's under them; the rest are
// the cost items that daily hours, quantities and claims are booked to.
export function CostCodesEditor({ job }) {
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
      ? "Replace this job's cost codes with new ones built from its estimates? (Only possible while nothing is booked to them.)"
      : "Build this job's cost codes from its estimates?"
    if (!window.confirm(warning)) return
    await quietly(save(`/costs/jobs/${job.id}/build-cost-codes/`, "POST").then((result) => setMessage(result.detail)))
  }

  async function handleAdd(event) {
    event.preventDefault()
    const body = { ...adding, job: job.id }
    for (const key of ["budget_qty", "budget_mh", "budget_cost"]) body[key] = Number(body[key]) || 0
    await quietly(save("/costs/cost-codes/", "POST", body).then(() => setAdding(EMPTY_CODE)))
  }

  // Budget of a group = sum of the cost items under it.
  const rolledUp = (code, key) =>
    list.filter((other) => leaves.has(other.id) && other.cbs.startsWith(`${code.cbs}.`)).reduce((sum, other) => sum + other[key], 0)
  const leafList = list.filter((code) => leaves.has(code.id))
  const total = (key) => leafList.reduce((sum, code) => sum + code[key], 0)

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Cost codes</CardTitle>
        <CardDescription>
          The job's cost breakdown. Build it from the estimates, then adjust: CBS sets the position (1, 1.2, 1.2.3), WBS is the
          code foremen book time to.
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
              <TableRow>
                <TableHead>CBS</TableHead>
                <TableHead>WBS</TableHead>
                <TableHead className="min-w-56">Description</TableHead>
                <TableHead>UOM</TableHead>
                <TableHead>Acct code</TableHead>
                <TableHead className="text-right">Budget qty</TableHead>
                <TableHead className="text-right">Budget MH</TableHead>
                <TableHead className="text-right">Budget $</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                    No cost codes yet. Build them from the estimates or add them below.
                  </TableCell>
                </TableRow>
              )}
              {list.map((code) => {
                const isGroup = !leaves.has(code.id)
                const depth = code.cbs.split(".").length - 1
                return (
                  <TableRow key={code.id} className={cn(isGroup && "bg-muted/50 font-medium hover:bg-muted/50")}>
                    <TableCell style={{ paddingLeft: `${depth * 12}px` }}>
                      <InlineField label="CBS" value={code.cbs} onSave={(cbs) => edit(code, { cbs })} className="h-7 w-24 text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="WBS" value={code.wbs} onSave={(wbs) => edit(code, { wbs })} className="h-7 w-20 text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="Description" value={code.description} onSave={(description) => edit(code, { description })} className="h-7 text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="UOM" value={code.unit} onSave={(unit) => edit(code, { unit })} className="h-7 w-16 text-xs" />
                    </TableCell>
                    <TableCell>
                      <InlineField label="Account code" value={code.acct_code} onSave={(acct_code) => edit(code, { acct_code })} className="h-7 w-28 text-xs" />
                    </TableCell>
                    {isGroup ? (
                      <>
                        <TableCell />
                        <TableCell className="text-right text-muted-foreground tabular-nums">{formatNumber(rolledUp(code, "budget_mh"))}</TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">{formatCurrency(rolledUp(code, "budget_cost"))}</TableCell>
                      </>
                    ) : (
                      ["budget_qty", "budget_mh", "budget_cost"].map((key) => (
                        <TableCell key={key}>
                          <InlineField
                            type="number"
                            label={key.replace("_", " ")}
                            value={Math.round(code[key] * 100) / 100}
                            onSave={(value) => edit(code, { [key]: value })}
                            className="ml-auto block h-7 w-28 text-xs"
                          />
                        </TableCell>
                      ))
                    )}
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
                  <TableCell colSpan={6}>Job budget ({leafList.length} cost items)</TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(total("budget_mh"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(total("budget_cost"))}</TableCell>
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
            ["acct_code", "Acct code", "w-28", "", false],
            ["budget_qty", "Qty", "w-20", "", false],
            ["budget_mh", "MH", "w-20", "", false],
            ["budget_cost", "Budget $", "w-28", "", false],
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
                className="h-7 text-xs"
              />
            </label>
          ))}
          <Button type="submit" size="sm" variant="outline">
            <Plus />
            Add code
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
