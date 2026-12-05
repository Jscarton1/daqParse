import { useState } from "react"
import { Plus, X } from "lucide-react"
import { InlineField } from "@/components/inline-field"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest } from "@/lib/api"
import { jobOptions } from "@/lib/costs/constants"
import { useApi } from "@/lib/use-api"
import { ErrorNote, FilterField, LoadingNote } from "@/pages/costs/shared"
import { JobsCell } from "./jobs-cell"

const PAGE_SIZE = 50

// An editable list for one of the company databases (employees, equipment).
//   path     e.g. "/costs/employees/"
//   columns  [{ key, label, type: "text" | "number", required, className }]
// Every row also gets its assigned jobs (which decide where it can be used on
// daily reports) and an active switch.
export function DatabaseTable({ title, description, path, columns, itemName, reloadKey = 0 }) {
  const items = useApi(`${path}?v=${reloadKey}`)
  const jobs = useApi("/costs/jobs/")
  const [error, setError] = useState(null)
  const [search, setSearch] = useState("")
  const [jobFilter, setJobFilter] = useState("")
  const [showInactive, setShowInactive] = useState(false)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const blank = Object.fromEntries(columns.map((column) => [column.key, ""]))
  const [adding, setAdding] = useState(blank)

  async function save(url, method, body) {
    setError(null)
    try {
      await apiRequest(url, { method, body })
      items.reload()
    } catch (problem) {
      setError(problem)
      throw problem
    }
  }
  const edit = (item, changes) => save(`${path}${item.id}/`, "PATCH", changes)

  async function handleAdd(event) {
    event.preventDefault()
    const body = { ...adding }
    for (const column of columns) if (column.type === "number") body[column.key] = Number(body[column.key]) || 0
    if (jobFilter) body.jobs = [Number(jobFilter)]
    await save(path, "POST", body).then(() => setAdding(blank), () => {})
  }

  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (items.data ?? []).filter(
    (item) =>
      (showInactive || item.active) &&
      (!jobFilter || item.jobs.includes(Number(jobFilter))) &&
      words.every((word) => columns.some((column) => String(item[column.key] ?? "").toLowerCase().includes(word)))
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <FilterField label="Search" className="w-64">
            <Input value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE_SIZE) }} placeholder={`Search ${itemName}s…`} />
          </FilterField>
          <FilterField label="Job" className="w-72">
            <Combobox
              aria-label="Filter by job"
              options={jobOptions(jobs.data ?? [])}
              allLabel="All jobs"
              value={jobFilter}
              onChange={(value) => { setJobFilter(value); setLimit(PAGE_SIZE) }}
            />
          </FilterField>
          <label className="flex h-8 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show inactive
          </label>
        </div>

        <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/40 p-3">
          {columns.map((column) => (
            <label key={column.key} className={`grid gap-1 text-[11px] font-medium text-muted-foreground ${column.addClassName ?? "w-32"}`}>
              {column.label}
              <Input
                type={column.type === "number" ? "number" : "text"}
                step="any"
                required={column.required}
                value={adding[column.key]}
                onChange={(e) => setAdding({ ...adding, [column.key]: e.target.value })}
                className="h-9 bg-card text-sm"
              />
            </label>
          ))}
          <Button type="submit" size="sm" variant="outline">
            <Plus />
            Add {itemName}
            {jobFilter && " to this job"}
          </Button>
        </form>

        <ErrorNote error={error ?? items.error} />
        {!items.data ? (
          <LoadingNote />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {matches.length} of {items.data.length} {itemName}s{matches.length > limit && `, showing the first ${limit}`}
            </p>
            <Table className="text-sm">
              <TableHeader className="bg-muted/60">
                <TableRow>
                  {columns.map((column) => (
                    <TableHead key={column.key} className={column.type === "number" ? "h-10 text-right" : "h-10"}>
                      {column.label}
                    </TableHead>
                  ))}
                  <TableHead>Jobs</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead>
                    <span className="sr-only">Delete</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {matches.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.length + 3} className="py-6 text-center text-muted-foreground">
                      Nothing found.
                    </TableCell>
                  </TableRow>
                )}
                {matches.slice(0, limit).map((item) => (
                  <TableRow key={item.id} className={`even:bg-muted/40 ${item.active ? "" : "opacity-60"}`}>
                    {columns.map((column) => (
                      <TableCell key={column.key} className="py-2.5">
                        <InlineField
                          type={column.type === "number" ? "number" : "text"}
                          label={column.label}
                          value={item[column.key]}
                          onSave={(value) => edit(item, { [column.key]: value })}
                          className={`h-9 bg-card text-sm ${column.className ?? ""} ${column.type === "number" ? "ml-auto block w-28" : ""}`}
                        />
                      </TableCell>
                    ))}
                    <TableCell>
                      <JobsCell jobIds={item.jobs} jobs={jobs.data ?? []} onChange={(ids) => edit(item, { jobs: ids }).catch(() => {})} />
                    </TableCell>
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label="Active"
                        className="size-4 accent-primary"
                        checked={item.active}
                        onChange={(e) => edit(item, { active: e.target.checked }).catch(() => {})}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Delete"
                        onClick={() => window.confirm(`Delete this ${itemName}?`) && save(`${path}${item.id}/`, "DELETE").catch(() => {})}
                      >
                        <X />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {matches.length > limit && (
              <div>
                <Button variant="outline" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  Show {Math.min(PAGE_SIZE, matches.length - limit)} more
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
