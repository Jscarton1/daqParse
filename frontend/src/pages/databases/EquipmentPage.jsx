import { useState } from "react"
import { FileSpreadsheet } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { apiRequest } from "@/lib/api"
import { ErrorNote, LoadingNote, PageHeader, SuccessNote } from "@/pages/costs/shared"
import { DatabaseTable } from "./database-table"

const COLUMNS = [
  { key: "unit_number", label: "Unit #", required: true, className: "w-24", addClassName: "w-24" },
  { key: "description", label: "Description", required: true, className: "min-w-48", addClassName: "w-56" },
  { key: "model_number", label: "Model", className: "w-24", addClassName: "w-24" },
  { key: "daily_rate", label: "Day rate", type: "number", addClassName: "w-24" },
  { key: "weekly_rate", label: "Week rate", type: "number", addClassName: "w-24" },
  { key: "monthly_rate", label: "Month rate", type: "number", addClassName: "w-24" },
  { key: "owner", label: "Owner", className: "w-20", addClassName: "w-20" },
]

export default function EquipmentPage() {
  const [version, setVersion] = useState(0)

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Databases"
        title="Equipment"
        description="The company equipment list with rental rates. Estimates price equipment from it; assign units to jobs so foremen can put them on daily reports."
      />
      <ImportCard onImported={() => setVersion((current) => current + 1)} />
      <DatabaseTable
        title="Equipment"
        description="The day rate prices each day a unit is on a daily report."
        path="/costs/equipment/"
        columns={COLUMNS}
        itemName="unit"
        reloadKey={version}
      />
    </div>
  )
}

// Loads (or refreshes) the list from the GEC rental-rate workbook, matching on unit #.
function ImportCard({ onImported }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  async function handleFile(file) {
    if (!file) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      setResult(await apiRequest("/costs/equipment/import/", { method: "POST", formData }))
      onImported()
    } catch (problem) {
      setError(problem)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Import from Excel</CardTitle>
        <CardDescription>
          Use the GEC rental-rate sheet (UNIT #, Equipment Description, model, serial and daily / weekly / monthly rates). Units
          already in the list are updated; new ones are added. Job assignments are kept.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-input px-4 py-4 hover:border-primary/50 hover:bg-accent/40">
          <input
            type="file"
            accept=".xlsx,.xlsm"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files[0])
              e.target.value = ""
            }}
          />
          <FileSpreadsheet className="size-5 text-primary" />
          <span className="text-sm font-medium">Choose the equipment workbook (.xlsx)</span>
        </label>
        {busy && <LoadingNote>Importing…</LoadingNote>}
        <ErrorNote error={error} />
        {result && (
          <SuccessNote>
            From sheet "{result.sheet}": {result.created} added, {result.updated} updated.
            {result.repeated_unit_numbers.length > 0 &&
              ` ${result.repeated_unit_numbers.length} unit numbers appear more than once in the sheet (${result.repeated_unit_numbers.join(", ")}); the last row of each was used.`}
          </SuccessNote>
        )}
      </CardContent>
    </Card>
  )
}
