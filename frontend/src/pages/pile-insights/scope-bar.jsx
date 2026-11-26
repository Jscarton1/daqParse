import { Combobox } from "@/components/ui/combobox"
import { plural } from "@/lib/format"
import { FilterField } from "@/pages/costs/shared"

// The business unit + project pickers at the top of the Insights and
// Commodity Curve pages. Picking a business unit narrows the project list to
// that unit's projects; projects from other units can't be picked.
//
//   onChange({ unit, project })  called with the new choices ("" = none)
//   allProjectsLabel             offer "all projects" (leave out when a project is required)
export function DaqScopeBar({ units, projects, unitId, projectNumber, onChange, allProjectsLabel }) {
  const project = projects.find((item) => item.number === projectNumber)
  const projectOptions = projects
    .filter((item) => !unitId || String(item.business_unit) === unitId)
    .map((item) => ({
      value: item.number,
      label: item.name ? `${item.number} · ${item.name}` : item.number,
      description: `${item.business_unit_name || "No business unit"} · ${plural(item.piles, "pile")}`,
    }))

  return (
    <div className="flex flex-wrap items-end gap-3">
      <FilterField label="Business unit" className="w-56">
        <Combobox
          aria-label="Business unit"
          options={units.map((unit) => ({ value: String(unit.id), label: unit.name }))}
          allLabel="Whole company"
          value={unitId}
          searchPlaceholder="Search business units…"
          onChange={(unit) => {
            // Keep the chosen project only if it belongs to the new unit.
            const keep = project && (!unit || String(project.business_unit) === String(unit))
            onChange({ unit, project: keep ? projectNumber : "" })
          }}
        />
      </FilterField>
      <FilterField label="Project" className="w-full max-w-80 sm:w-80">
        <Combobox
          aria-label="Project"
          options={projectOptions}
          allLabel={allProjectsLabel && (unitId ? `${allProjectsLabel} in this unit` : allProjectsLabel)}
          value={projectNumber}
          placeholder="Choose a project"
          searchPlaceholder="Search by number or name…"
          emptyText={unitId ? "No projects in this business unit yet." : "No projects yet."}
          onChange={(number) => onChange({ unit: unitId, project: number })}
        />
      </FilterField>
    </div>
  )
}
