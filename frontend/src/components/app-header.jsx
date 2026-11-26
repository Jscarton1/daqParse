import { Link, NavLink, useLocation, useNavigate } from "react-router"
import { ChevronDown, LogOut } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { NAV_SECTIONS, isWithin } from "@/lib/navigation"
import { cn } from "@/lib/utils"

// Every heading looks the same until it's clicked: no highlight for the
// current section and no background on hover, just a slightly darker label.
const itemClasses =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-3 py-1.5 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"

// The section headings use the heading font (Saira); Log out uses Arial.
const headingClasses = cn(itemClasses, "font-heading text-sm font-bold")

// A heading that opens a dropdown of its pages when clicked.
function SectionMenu({ section }) {
  const { pathname } = useLocation()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          headingClasses,
          "group data-popup-open:bg-accent data-popup-open:text-accent-foreground"
        )}
      >
        {section.label}
        <ChevronDown className="size-3.5 opacity-70 transition-transform group-data-popup-open:rotate-180" />
      </DropdownMenuTrigger>

      <DropdownMenuContent sideOffset={8} className="w-auto min-w-44">
        {section.children.map((child) => (
          <DropdownMenuItem
            key={child.to}
            render={<Link to={child.to} />}
            className={cn(
              "px-2.5 py-1.5 text-[13px]",
              isWithin(pathname, child.to) && "font-medium text-primary"
            )}
          >
            {child.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppHeader() {
  const navigate = useNavigate()

  function handleLogout() {
    localStorage.removeItem("access")
    localStorage.removeItem("refresh")
    navigate("/")
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/90 backdrop-blur print:hidden">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 md:px-10">
        <nav className="-mx-1 flex min-w-0 items-center gap-0.5 overflow-x-auto p-1">
          {NAV_SECTIONS.map((section) =>
            section.children ? (
              <SectionMenu key={section.to} section={section} />
            ) : (
              <NavLink key={section.to} to={section.to} className={headingClasses}>
                {section.label}
              </NavLink>
            )
          )}
        </nav>

        <button
          type="button"
          onClick={handleLogout}
          title="Log out"
          className={cn(itemClasses, "ml-auto shrink-0 text-[13px] font-medium")}
        >
          <LogOut className="size-4" />
          <span className="hidden sm:inline">Log out</span>
        </button>
      </div>
    </header>
  )
}
