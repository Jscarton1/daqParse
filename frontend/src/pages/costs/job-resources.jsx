import { useState } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { apiRequest } from "@/lib/api"
import { formatCurrency } from "@/lib/format"
import { useApi } from "@/lib/use-api"
import { ErrorNote } from "./shared"

// Which employees and equipment are assigned to a job. Daily reports for the
// job can only use what's assigned here (the same assignments show on the
// Databases pages).
export function JobResources({ job }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ResourceList
        job={job}
        title="Crew"
        description="People who can be put on this job's daily reports."
        path="/costs/employees/"
        empty="No one assigned yet."
        label={(person) => person.name}
        detail={(person) => [person.employee_number, person.craft, person.hourly_cost ? `${formatCurrency(person.hourly_cost)}/h` : null].filter(Boolean).join(" · ")}
      />
      <ResourceList
        job={job}
        title="Equipment"
        description="Units that can be put on this job's daily reports."
        path="/costs/equipment/"
        empty="No equipment assigned yet."
        label={(item) => `${item.unit_number} · ${item.description}`}
        detail={(item) => (item.daily_rate ? `${formatCurrency(item.daily_rate)}/day` : "No day rate")}
      />
    </div>
  )
}

function ResourceList({ job, title, description, path, empty, label, detail }) {
  const all = useApi(`${path}?active=true`)
  const [error, setError] = useState(null)
  const items = all.data ?? []
  const assigned = items.filter((item) => item.jobs.includes(job.id))
  const available = items.filter((item) => !item.jobs.includes(job.id))

  async function setJobs(item, jobs) {
    setError(null)
    try {
      await apiRequest(`${path}${item.id}/`, { method: "PATCH", body: { jobs } })
      all.reload()
    } catch (problem) {
      setError(problem)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {title} ({assigned.length})
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Combobox
          aria-label={`Assign ${title.toLowerCase()}`}
          options={available.map((item) => ({ value: String(item.id), label: label(item), description: detail(item) }))}
          value=""
          placeholder={`Assign ${title.toLowerCase()} to this job…`}
          emptyText={items.length ? "Everything is already assigned." : "The database is empty. Add some under Databases."}
          onChange={(id) => {
            const item = items.find((entry) => String(entry.id) === String(id))
            if (item) setJobs(item, [...item.jobs, job.id])
          }}
        />
        <ErrorNote error={error ?? all.error} />
        {assigned.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {assigned.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{label(item)}</p>
                  <p className="truncate text-xs text-muted-foreground">{detail(item)}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Remove ${label(item)} from this job`}
                  onClick={() => setJobs(item, item.jobs.filter((id) => id !== job.id))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
