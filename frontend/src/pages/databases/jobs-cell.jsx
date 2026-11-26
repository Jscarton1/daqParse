import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Combobox } from "@/components/ui/combobox"
import { jobNumber, jobOptions } from "@/lib/costs/constants"

// The jobs a person or piece of equipment is assigned to, as removable chips
// plus a searchable picker to add one. onChange(newJobIds) saves the list.
export function JobsCell({ jobIds, jobs, onChange }) {
  const byId = new Map(jobs.map((job) => [job.id, job]))
  return (
    <div className="flex min-w-56 flex-wrap items-center gap-1">
      {jobIds.map((id) => (
        <span key={id} className="inline-flex items-center gap-0.5 rounded-full bg-accent py-0.5 pr-0.5 pl-2 text-xs text-accent-foreground">
          {byId.has(id) ? jobNumber(byId.get(id)) : `#${id}`}
          <Button variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove from ${jobNumber(byId.get(id))}`} onClick={() => onChange(jobIds.filter((other) => other !== id))}>
            <X />
          </Button>
        </span>
      ))}
      <Combobox
        aria-label="Assign to a job"
        className="w-28"
        options={jobOptions(jobs.filter((job) => !jobIds.includes(job.id)))}
        value=""
        placeholder="+ Job"
        searchPlaceholder="Search jobs…"
        emptyText={jobs.length ? "Assigned to every job." : "No jobs yet."}
        onChange={(id) => onChange([...jobIds, Number(id)])}
      />
    </div>
  )
}
