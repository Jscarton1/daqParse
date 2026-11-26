import { Link, useNavigate } from "react-router"
import { CircleAlert, CircleCheck, CircleX, Clock, Info, LoaderCircle } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { Combobox } from "@/components/ui/combobox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { REPORT_PERIODS, jobOptions, reportPeriod } from "@/lib/costs/constants"
import { cn } from "@/lib/utils"

// Page title with an optional line above and below it and buttons on the right.
export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-medium tracking-wide text-primary uppercase">{eyebrow}</p>}
        <h1 className="font-heading text-2xl font-black">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 print:hidden">{actions}</div>}
    </div>
  )
}

// A labelled text box for forms. onChange gets the new text.
export function TextField({ label, value, onChange, type = "text", ...props }) {
  const id = `field-${label.toLowerCase().replace(/\W+/g, "-")}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} type={type} value={value ?? ""} onChange={(e) => onChange(e.target.value)} {...props} />
    </Field>
  )
}

// A small label sitting above a filter control.
export function FilterField({ label, children, className }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

// The business unit + job pickers at the top of the Estimate, Planning and
// Execution pages. Picking a business unit narrows the job list to that
// unit's jobs; jobs from other units can't be picked.
//   basePath  e.g. "/costs/estimate" (the job's page is basePath/<job id>)
//   eligible  which jobs belong on this page, e.g. only jobs in execution
export function JobScopeBar({ basePath, units, jobs, job, unitId, eligible = () => true, children }) {
  const navigate = useNavigate()
  const choices = jobs.filter((item) => (!unitId || String(item.business_unit) === String(unitId)) && eligible(item))
  const withUnit = (path, unit) => (unit ? `${path}?unit=${unit}` : path)

  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <FilterField label="Business unit" className="w-52">
        <Combobox
          aria-label="Business unit"
          options={units.map((unit) => ({ value: String(unit.id), label: unit.name }))}
          allLabel="All business units"
          value={unitId ?? ""}
          searchPlaceholder="Search business units…"
          onChange={(value) => {
            // Keep the open job only if it belongs to the newly chosen unit.
            const keepJob = job && (!value || String(job.business_unit) === String(value))
            navigate(withUnit(keepJob ? `${basePath}/${job.id}` : basePath, value))
          }}
        />
      </FilterField>
      <FilterField label="Job" className="w-full max-w-96 sm:w-96">
        <Combobox
          aria-label="Job"
          options={jobOptions(choices)}
          value={job?.id ?? ""}
          placeholder="Choose a job"
          searchPlaceholder="Search by number or name…"
          emptyText={unitId ? "No jobs in this business unit here." : "No jobs here yet."}
          onChange={(value) => navigate(withUnit(`${basePath}/${value}`, unitId))}
        />
      </FilterField>
      {children}
    </div>
  )
}

// Period presets plus from / to dates. value: { preset, from, to }
export function PeriodPicker({ value, onChange }) {
  return (
    <>
      <FilterField label="Report period">
        <NativeSelect
          aria-label="Report period"
          className="w-40"
          value={value.preset}
          onChange={(e) => onChange(e.target.value === "custom" ? { ...value, preset: "custom" } : reportPeriod(e.target.value))}
        >
          {REPORT_PERIODS.map((period) => (
            <option key={period.id} value={period.id}>
              {period.label}
            </option>
          ))}
        </NativeSelect>
      </FilterField>
      <FilterField label="From">
        <Input
          type="date"
          aria-label="From"
          className="w-36"
          value={value.from ?? ""}
          onChange={(e) => onChange({ preset: "custom", from: e.target.value || null, to: value.to })}
        />
      </FilterField>
      <FilterField label="To">
        <Input
          type="date"
          aria-label="To"
          className="w-36"
          value={value.to ?? ""}
          onChange={(e) => onChange({ preset: "custom", from: value.from, to: e.target.value || null })}
        />
      </FilterField>
    </>
  )
}

const STATUS_STYLES = {
  won: { icon: CircleCheck, label: "Won", className: "text-primary" },
  lost: { icon: CircleX, label: "Lost", className: "text-muted-foreground" },
  pending: { icon: Clock, label: "Pending", className: "text-muted-foreground" },
}

// A bid's status as an icon plus a word, never color alone.
export function StatusBadge({ status }) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.pending
  const Icon = style.icon
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Icon className={cn("size-3.5", style.className)} />
      {style.label}
    </span>
  )
}

// A highlighted note across the page.
export function Notice({ children, action }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-accent px-4 py-3 text-sm text-accent-foreground print:hidden">
      <Info className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  )
}

// A button-looking link.
export function LinkButton({ to, variant = "outline", size = "default", className, children }) {
  return (
    <Link to={to} className={cn(buttonVariants({ variant, size }), className)}>
      {children}
    </Link>
  )
}

export function LoadingNote({ children = "Loading…" }) {
  return (
    <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <LoaderCircle className="size-4 animate-spin" />
      {children}
    </p>
  )
}

// An error message, e.g. from a failed save. Renders nothing without one.
export function ErrorNote({ error, className }) {
  if (!error) return null
  return (
    <p role="alert" className={cn("flex items-start gap-2 text-sm text-destructive", className)}>
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      {typeof error === "string" ? error : error.message}
    </p>
  )
}

// A success message after saving.
export function SuccessNote({ children }) {
  if (!children) return null
  return (
    <p className="flex items-start gap-2 text-sm text-primary">
      <CircleCheck className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  )
}
