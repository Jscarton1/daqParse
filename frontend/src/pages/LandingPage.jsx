import { Outlet } from "react-router"
import { AppFooter } from "@/components/app-footer"
import { AppHeader } from "@/components/app-header"

// The frame every logged-in page sits in: navigation bar on top,
// the current page in the middle (drawn by <Outlet />), and the footer
// with the logo and the previous / next page arrows.
export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AppHeader />

      <main className="flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 md:px-10 md:py-10">
          <Outlet />
        </div>
      </main>

      <AppFooter />
    </div>
  )
}
