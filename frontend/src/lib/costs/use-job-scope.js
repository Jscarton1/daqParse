import { useParams, useSearchParams } from "react-router"
import { useApi } from "@/lib/use-api"

// Reads which job and business unit a Costs page is showing:
//   /costs/estimate/12?unit=3  ->  job 12, business unit 3
// When no unit is in the address, the open job's own unit is used.
export function useJobScope() {
  const { jobId } = useParams()
  const [searchParams] = useSearchParams()
  const units = useApi("/costs/business-units/")
  const jobs = useApi("/costs/jobs/")

  const job = jobs.data?.find((item) => String(item.id) === String(jobId)) ?? null
  const unitId = searchParams.get("unit") ?? (job ? String(job.business_unit) : "")

  return {
    jobId,
    job,
    unitId,
    units: units.data ?? [],
    jobs: jobs.data ?? [],
    loading: !jobs.data && !jobs.error,
    error: jobs.error ?? units.error,
    reloadJobs: jobs.reload,
  }
}
