import { PageHeader } from "@/pages/costs/shared"
import { DatabaseTable } from "./database-table"

const COLUMNS = [
  { key: "employee_number", label: "Employee #", className: "w-24", addClassName: "w-24" },
  { key: "name", label: "Name", required: true, className: "min-w-40", addClassName: "w-48" },
  { key: "craft", label: "Craft", className: "w-32" },
  { key: "hourly_cost", label: "Hourly cost ($)", type: "number", addClassName: "w-28" },
]

export default function EmployeesPage() {
  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Databases"
        title="Employees"
        description="Everyone who can appear on a daily report. Assign each person to the jobs they work on; a job's daily report only offers its assigned people."
      />
      <DatabaseTable
        title="Employees"
        description="Hourly cost is what an hour costs the job (wage plus burden); it prices the hours on daily reports and in the cost report."
        path="/costs/employees/"
        columns={COLUMNS}
        itemName="employee"
      />
    </div>
  )
}
