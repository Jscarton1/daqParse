import { useState } from "react"
import { Download, LoaderCircle, Table2 } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { downloadFile } from "@/lib/api"
import { formatDate, formatTimeOfDay } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { ErrorNote, FilterField, LoadingNote } from "@/pages/costs/shared"

// Rows of each table drawn on screen. The Excel file always has every row.
const ROWS_ON_SCREEN = 1000

// Pick one pile and see its recorded data the way pandas shows a DataFrame:
// numbered rows under the file's column headers. "Download Excel" saves the
// same tables (every row) plus the pile's details as an .xlsx printout.
export function PileDataCard({ piles, pileId, techniqueLabels, onChoose }) {
  const options = piles.map((pile) => ({
    value: String(pile.id),
    label: `${pile.name} · ${pile.project}`,
    description: `${formatDate(pile.date)} ${formatTimeOfDay(pile.started_at)} · ${techniqueLabels[pile.technique] ?? pile.technique}`,
  }))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pile data</CardTitle>
        <CardDescription>Everything the rig recorded for one pile, as a table with the file's column headers.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <FilterField label="Pile" className="w-full max-w-96">
          <Combobox
            aria-label="Pile"
            options={options}
            value={pileId}
            placeholder="Choose a pile"
            searchPlaceholder="Search by pile, project or date…"
            onChange={onChoose}
          />
        </FilterField>
        {pileId ? (
          // The key gives each pile a fresh viewer (first table, no old errors).
          <PileData key={pileId} pileId={pileId} />
        ) : (
          <EmptyState
            icon={Table2}
            title="No pile chosen"
            description='Pick a pile above, or press "View" next to one in the list below.'
          />
        )}
      </CardContent>
    </Card>
  )
}

function PileData({ pileId }) {
  const { data, error, loading } = useApi(`/daq/piles/${pileId}/?limit=${ROWS_ON_SCREEN}`)
  const [tableIndex, setTableIndex] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState(null)

  if (loading && !data) return <LoadingNote>Loading the pile's data…</LoadingNote>
  if (error) return <ErrorNote error={error} />
  if (!data) return null

  const table = data.tables[tableIndex] ?? data.tables[0]

  async function download() {
    setDownloading(true)
    setDownloadError(null)
    try {
      const name = `${data.pile.project}_${data.pile.name}`.replace(/[^\w.-]+/g, "_")
      await downloadFile(`/daq/piles/${pileId}/excel/`, `${name}.xlsx`)
    } catch (problem) {
      setDownloadError(problem)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
          {data.facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="truncate font-medium tabular-nums" title={String(fact.value)}>
                {fact.value === "" || fact.value == null ? "–" : String(fact.value)}
              </dd>
            </div>
          ))}
        </dl>
        <Button variant="outline" onClick={download} disabled={downloading}>
          {downloading ? <LoaderCircle className="animate-spin" /> : <Download />}
          {downloading ? "Preparing…" : "Download Excel"}
        </Button>
      </div>
      <ErrorNote error={downloadError} />

      {data.tables.length > 1 && (
        <div role="tablist" aria-label="Tables" className="flex flex-wrap gap-1 rounded-lg bg-muted p-0.5">
          {data.tables.map((item, index) => (
            <button
              key={item.title}
              type="button"
              role="tab"
              aria-selected={item === table}
              onClick={() => setTableIndex(index)}
              className={cn(
                "rounded-md px-3 py-1 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                item === table ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}

      {table ? <DataFrameTable table={table} /> : <p className="text-sm text-muted-foreground">This pile has no readings.</p>}
    </div>
  )
}

// One cell's value as pandas would print it.
function formatCell(value, column) {
  if (value == null) return ""
  if (typeof value === "boolean") return value ? "True" : "False"
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)))
  if (column === "Recorded at") return value.replace("T", " ")
  return String(value)
}

// A scrolling table with headers that stay in view and pandas-style row numbers (from 0).
function DataFrameTable({ table }) {
  return (
    <div className="grid gap-2">
      <div className="max-h-[32rem] overflow-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-max min-w-full border-separate border-spacing-0 text-xs tabular-nums">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-20 border-b border-border bg-muted px-2 py-1.5" />
              {table.columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="sticky top-0 z-10 border-b border-border bg-muted px-2 py-1.5 text-right font-medium whitespace-nowrap"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index} className="hover:bg-muted/40">
                <th
                  scope="row"
                  className="sticky left-0 border-b border-border bg-card px-2 py-1 text-right font-medium text-muted-foreground"
                >
                  {index}
                </th>
                {row.map((value, column) => (
                  <td key={column} className="border-b border-border px-2 py-1 text-right whitespace-nowrap">
                    {formatCell(value, table.columns[column])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {table.total_rows > table.rows.length
          ? `Showing the first ${table.rows.length.toLocaleString()} of ${table.total_rows.toLocaleString()} rows. The Excel file has every row.`
          : `${table.total_rows.toLocaleString()} rows × ${table.columns.length} columns`}
      </p>
    </div>
  )
}
