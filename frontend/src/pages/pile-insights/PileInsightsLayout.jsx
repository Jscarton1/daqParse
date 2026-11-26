import { NavLink, Outlet } from "react-router"
import { getSection } from "@/lib/navigation"
import { cn } from "@/lib/utils"

// The tabs come from the same list as the header's dropdown (lib/navigation.js),
// so the two always match.
const TABS = getSection("/pile-insights").children

// On-page tabs shared by the three Pile Insights screens.
// <Outlet /> draws whichever tab is selected.
export default function PileInsightsLayout() {
  return (
    <>
      {/* <nav className="mb-8 flex gap-6 overflow-x-auto border-b border-border">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              cn(
                "-mb-px whitespace-nowrap border-b-2 pb-2.5 text-sm outline-none transition-colors focus-visible:text-foreground",
                isActive
                  ? "border-primary font-medium text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav> */}

      <Outlet />
    </>
  )
}
