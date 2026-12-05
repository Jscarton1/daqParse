import { Link, Outlet, useLocation } from "react-router"
import { ArrowLeft } from "lucide-react"
import { AppFooter } from "@/components/app-footer"
import { AppHeader } from "@/components/app-header"

// Which dashboard each part of the app returns to.
function dashboardFor(pathname) {
  if (pathname.startsWith("/pile-insights")) {
    return pathname.startsWith("/pile-insights/insights") ? null : { to: "/pile-insights/insights", label: "Pile insights dashboard" }
  }
  if (pathname.startsWith("/costs/dashboard")) return null
  if (pathname.startsWith("/costs/")) {
    const phase = pathname.split("/")[2] // estimate, planning or execution
    return { to: `/costs/dashboard?phase=${phase}`, label: "Costs dashboard" }
  }
  if (pathname.startsWith("/planning")) return { to: "/costs/dashboard?phase=execution", label: "Costs dashboard" }
  if (pathname.startsWith("/databases")) return { to: "/costs/dashboard", label: "Costs dashboard" }
  return null
}

// The frame every logged-in page sits in: navigation bar on top, a link back
// to the dashboard, the current page in the middle (drawn by <Outlet />), and
// the footer with the logo and the previous / next page arrows. Pages use the
// full width of the screen, with a little padding at the sides.
export default function LandingPage() {
  const { pathname } = useLocation()
  const dashboard = dashboardFor(pathname)

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AppHeader />

      <main className="flex-1">
        <div className="w-full px-4 py-6 md:px-6 md:py-8 xl:px-8">
          {dashboard && (
            <Link
              to={dashboard.to}
              className="mb-4 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 print:hidden"
            >
              <ArrowLeft className="size-4" />
              Back to {dashboard.label.toLowerCase()}
            </Link>
          )}
          <Outlet />
        </div>
      </main>

      <AppFooter />
    </div>
  )
}
