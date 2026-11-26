import { useNavigate, useParams } from "react-router"
import { Card, CardContent } from "@/components/ui/card"
import { Combobox } from "@/components/ui/combobox"
import { EmptyState } from "@/components/empty-state"
import { jobOptions } from "@/lib/costs/constants"
import { useApi } from "@/lib/use-api"
import { CostCodesEditor } from "@/pages/costs/cost-codes-editor"
import { FilterField, LoadingNote, PageHeader } from "@/pages/costs/shared"
import { ListTree } from "lucide-react"

// Cost codes belong to a job: pick the job, then edit its codes. (The same
// editor is on each job's Planning page.)
export default function CostCodesPage() {
  const { jobId } = useParams()
  const navigate = useNavigate()
  const jobs = useApi("/costs/jobs/")
  const job = (jobs.data ?? []).find((item) => String(item.id) === String(jobId))

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Databases"
        title="Cost codes"
        description="Each job has its own cost codes (WBS). Daily reports offer only the chosen job's codes."
      />
      <FilterField label="Job" className="w-full max-w-96 sm:w-96">
        <Combobox
          aria-label="Job"
          options={jobOptions(jobs.data ?? [])}
          value={job?.id ?? ""}
          placeholder="Choose a job"
          onChange={(id) => navigate(`/databases/cost-codes/${id}`)}
        />
      </FilterField>
      {!jobs.data ? (
        <LoadingNote />
      ) : job ? (
        <CostCodesEditor key={job.id} job={job} />
      ) : (
        <Card>
          <CardContent>
            <EmptyState icon={ListTree} title="Choose a job" description="Pick a job above to see and edit its cost codes." />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
