import { useState } from "react"
import { Plus, X } from "lucide-react"
import { InlineField } from "@/components/inline-field"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiRequest } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { ErrorNote, LoadingNote, PageHeader } from "@/pages/costs/shared"

// The company's business units. Every job belongs to one, and the Costs pages
// can be narrowed to a single unit.
export default function BusinessUnitsPage() {
  const units = useApi("/costs/business-units/")
  const [name, setName] = useState("")
  const [error, setError] = useState(null)

  async function save(path, method, body) {
    setError(null)
    try {
      await apiRequest(path, { method, body })
      units.reload()
    } catch (problem) {
      setError(problem)
      throw problem
    }
  }

  return (
    <div className="grid gap-6">
      <PageHeader eyebrow="Databases" title="Business units" description="Every job belongs to one business unit." />
      <Card>
        <CardHeader>
          <CardTitle>Business units</CardTitle>
          <CardDescription>Rename a unit by editing its name. Units with jobs can't be deleted.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              save("/costs/business-units/", "POST", { name }).then(() => setName(""), () => {})
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <Input aria-label="New business unit" required className="w-64" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Southeast" />
            <Button type="submit">
              <Plus />
              Add business unit
            </Button>
          </form>
          <ErrorNote error={error ?? units.error} />
          {!units.data ? (
            <LoadingNote />
          ) : units.data.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No business units yet.</p>
          ) : (
            <Table>
              <TableHeader className="bg-muted/60">
                <TableRow>
                  <TableHead className="h-10">Name</TableHead>
                  <TableHead className="h-10 text-right">Jobs</TableHead>
                  <TableHead>
                    <span className="sr-only">Remove</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {units.data.map((unit) => (
                  <TableRow key={unit.id} className="even:bg-muted/40">
                    <TableCell className="py-2.5">
                      <InlineField label="Name" value={unit.name} onSave={(value) => save(`/costs/business-units/${unit.id}/`, "PATCH", { name: value })} className="h-9 max-w-xs bg-card" />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{unit.job_count}</TableCell>
                    <TableCell className="w-10">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete ${unit.name}`}
                        onClick={() => window.confirm(`Delete ${unit.name}?`) && save(`/costs/business-units/${unit.id}/`, "DELETE").catch(() => {})}
                      >
                        <X />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
