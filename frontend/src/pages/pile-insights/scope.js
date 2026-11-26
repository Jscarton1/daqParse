// "unit=3&project=24040": the Insights / Commodity Curve choices as an address
// query, leaving out empty ones. Used to link from one page to the other.
export function scopeQuery(unit, project) {
  const params = new URLSearchParams()
  if (unit) params.set("unit", unit)
  if (project) params.set("project", project)
  return params.toString()
}
