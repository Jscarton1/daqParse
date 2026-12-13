// The site's sections, used by the top header bar and the footer's arrows.
// A section with `children` gets a dropdown in the header, and the footer's
// previous / next arrows step through its children in this order.
// `perJob: true` marks pages whose address can end in a job id
// (/costs/estimate/12); the arrows keep the job when moving between them.
// To add a page: add an entry here, then a matching <Route> in App.jsx.
export const NAV_SECTIONS = [
  {
    label: "DAQ Pile Insights",
    to: "/pile-insights",
    children: [
      { label: "Upload & Parse", to: "/pile-insights/upload" },
      { label: "Commodity Curve", to: "/pile-insights/curves" },
      { label: "Insights", to: "/pile-insights/insights" },
    ],
  },
  {
    label: "Costs",
    to: "/costs",
    children: [
      { label: "Dashboard", to: "/costs/dashboard" },
      { label: "Estimate", to: "/costs/estimate", perJob: true },
      { label: "Planning", to: "/costs/planning", perJob: true },
      { label: "Execution", to: "/costs/execution", perJob: true },
    ],
  },
  { label: "Daily Planning", to: "/planning" },
  {
    label: "Databases",
    to: "/databases",
    children: [
      { label: "Business Units", to: "/databases/business-units" },
      { label: "Employees", to: "/databases/employees" },
      { label: "Equipment", to: "/databases/equipment" },
      { label: "Cost Codes", to: "/databases/cost-codes" },
    ],
  },
]

export function getSection(to) {
  return NAV_SECTIONS.find((section) => section.to === to)
}

// True when the address is the page itself or one of its sub-pages,
// e.g. "/costs/estimate/12" is inside "/costs/estimate".
export function isWithin(pathname, to) {
  return pathname === to || pathname.startsWith(`${to}/`)
}

// Works out where an address sits among its section's pages and where the
// footer's arrows should go. Returns null outside sections with children.
export function findPagePosition(pathname) {
  for (const section of NAV_SECTIONS) {
    const pages = section.children ?? []
    const index = pages.findIndex((page) => isWithin(pathname, page.to))
    if (index === -1) continue

    const current = pages[index]
    const rest = pathname.slice(current.to.length) // e.g. "/12"
    const target = (page) => page && { ...page, href: current.perJob && page.perJob ? `${page.to}${rest}` : page.to }
    return { section, previous: target(pages[index - 1]), next: target(pages[index + 1]) }
  }
  return null
}
