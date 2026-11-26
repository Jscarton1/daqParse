import { useState } from "react"
import { Link } from "react-router"
import { ChartScatter, X } from "lucide-react"
import { ScatterChart } from "@/components/charts/scatter-chart"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { NativeSelect } from "@/components/ui/native-select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCurrency, formatNumber } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { ErrorNote, FilterField, LoadingNote, StatusBadge } from "./shared"

const perUnit = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
const PREFERRED_UNITS = ["LF", "CY", "SF", "EA"]
const BASES = [
  { value: "total_bid", label: "Total bid" },
  { value: "total_cost", label: "Total cost" },
]

// Unit price comparison: for the jobs you pick, $ per unit (y) against the
// job's total quantity in that unit (x), for one technique. E.g. ACIP jobs by
// LF of pile: do bigger jobs come in cheaper per LF?
//
// Quantities come from each estimate's job quantities (the sheet's JOB
// QUANTITIES block, or typed on the estimate). A job with several estimates of
// the technique adds them up.
//   query  the dashboard's filters (business unit, bid dates) as an address query
export function UnitPriceComparison({ query }) {
  const data = useApi(`/costs/dashboard/unit-prices/?${query}`)
  const [technique, setTechnique] = useState("")
  const [unit, setUnit] = useState("")
  const [basis, setBasis] = useState("total_bid")
  const [picked, setPicked] = useState(null) // null = every job; otherwise a list of job ids

  const rows = (data.data ?? []).filter((row) => Object.keys(row.quantities).length > 0)
  const techniques = [...new Map(rows.map((row) => [row.technique, row.technique_label])).entries()]
  const activeTechnique = techniques.some(([value]) => value === technique) ? technique : (techniques[0]?.[0] ?? "")
  const ofTechnique = rows.filter((row) => row.technique === activeTechnique)
  // Units in the order they're offered: the one most jobs share first, then
  // the usual pricing units (LF, CY, SF, EA), then A to Z.
  const jobsWith = (name) => new Set(ofTechnique.filter((row) => row.quantities[name]).map((row) => row.job_id)).size
  const rank = (name) => (PREFERRED_UNITS.includes(name) ? PREFERRED_UNITS.indexOf(name) : PREFERRED_UNITS.length)
  const units = [...new Set(ofTechnique.flatMap((row) => Object.keys(row.quantities)))].sort(
    (a, b) => jobsWith(b) - jobsWith(a) || rank(a) - rank(b) || a.localeCompare(b)
  )
  const activeUnit = units.includes(unit) ? unit : (units[0] ?? "")

  // One entry per job: its estimates of the technique that have the unit, added up.
  const jobs = []
  for (const row of ofTechnique) {
    const quantity = row.quantities[activeUnit]
    if (!quantity) continue
    let job = jobs.find((item) => item.id === row.job_id)
    if (!job) jobs.push((job = { id: row.job_id, number: row.job_number, name: row.job_name, status: row.status, quantity: 0, amount: 0, labels: [] }))
    job.quantity += quantity.quantity
    job.amount += row[basis]
    job.labels.push(quantity.label)
  }
  const shown = picked ? jobs.filter((job) => picked.includes(job.id)) : jobs
  const others = jobs.filter((job) => !shown.includes(job))
  const basisLabel = BASES.find((item) => item.value === basis).label.toLowerCase()

  function remove(id) {
    setPicked(shown.filter((job) => job.id !== id).map((job) => job.id))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Unit price comparison</CardTitle>
        <CardDescription>
          Pick the jobs to compare. Each dot is a job: its total {activeUnit || "quantity"} across the technique's estimates (across), and its{" "}
          {basisLabel} per {activeUnit || "unit"} (up).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ErrorNote error={data.error} />
        {data.loading && !data.data ? (
          <LoadingNote />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ChartScatter}
            title="No job quantities yet"
            description="Estimates need job quantities (e.g. 12,000 LF of pile). They're read from the sheet's JOB QUANTITIES block, or can be typed on an estimate."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <FilterField label="Technique">
                <NativeSelect aria-label="Technique" className="w-52" value={activeTechnique} onChange={(e) => { setTechnique(e.target.value); setPicked(null) }}>
                  {techniques.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </FilterField>
              <FilterField label="Unit">
                <NativeSelect aria-label="Unit" className="w-28" value={activeUnit} onChange={(e) => { setUnit(e.target.value); setPicked(null) }}>
                  {units.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </NativeSelect>
              </FilterField>
              <FilterField label="Price">
                <NativeSelect aria-label="Price" className="w-36" value={basis} onChange={(e) => setBasis(e.target.value)}>
                  {BASES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </NativeSelect>
              </FilterField>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-muted-foreground">Jobs</span>
              {shown.map((job) => (
                <span key={job.id} className="inline-flex items-center gap-0.5 rounded-full bg-accent py-0.5 pr-0.5 pl-2 text-xs text-accent-foreground">
                  {job.number}
                  <Button variant="ghost" size="icon-xs" className="size-5" aria-label={`Leave out ${job.number}`} onClick={() => remove(job.id)}>
                    <X />
                  </Button>
                </span>
              ))}
              {others.length > 0 && (
                <Combobox
                  aria-label="Add a job"
                  className="w-36"
                  options={others.map((job) => ({ value: String(job.id), label: job.number, description: job.name }))}
                  value=""
                  placeholder="+ Job"
                  searchPlaceholder="Search jobs…"
                  onChange={(id) => setPicked([...shown.map((job) => job.id), Number(id)])}
                />
              )}
              {picked && others.length > 0 && (
                <Button variant="ghost" size="xs" onClick={() => setPicked(null)}>
                  Show all {jobs.length}
                </Button>
              )}
            </div>

            {shown.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No jobs picked. Add one above.</p>
            ) : (
              <>
                <ScatterChart
                  points={shown.map((job) => ({
                    key: job.id,
                    x: job.quantity,
                    y: job.amount / job.quantity,
                    label: job.number,
                    title: `${job.number} · ${job.name}`,
                    rows: [
                      [`per ${activeUnit}`, perUnit.format(job.amount / job.quantity)],
                      [activeUnit, formatNumber(job.quantity)],
                      [basisLabel, formatCurrency(job.amount)],
                    ],
                  }))}
                  xLabel={`Total quantity (${activeUnit})`}
                  yLabel={`${BASES.find((item) => item.value === basis).label} per ${activeUnit}`}
                  formatX={(value) => formatNumber(value)}
                  formatY={(value) => (value >= 1000 ? formatCurrency(value) : perUnit.format(value).replace(/\.00$/, ""))}
                />
                <Table className="tabular-nums">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Job</TableHead>
                      <TableHead>Quantity from</TableHead>
                      <TableHead className="text-right">{activeUnit}</TableHead>
                      <TableHead className="text-right">{BASES.find((item) => item.value === basis).label}</TableHead>
                      <TableHead className="text-right">Per {activeUnit}</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...shown]
                      .sort((a, b) => a.quantity - b.quantity)
                      .map((job) => (
                        <TableRow key={job.id}>
                          <TableCell>
                            <Link to={`/costs/estimate/${job.id}`} className="font-medium text-primary hover:underline">
                              {job.number}
                            </Link>
                            <span className="block text-xs text-muted-foreground">{job.name}</span>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{job.labels.join(" + ")}</TableCell>
                          <TableCell className="text-right">{formatNumber(job.quantity)}</TableCell>
                          <TableCell className="text-right">{formatCurrency(job.amount)}</TableCell>
                          <TableCell className="text-right font-medium">{perUnit.format(job.amount / job.quantity)}</TableCell>
                          <TableCell>
                            <StatusBadge status={job.status} />
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
