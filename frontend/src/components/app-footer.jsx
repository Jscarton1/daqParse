import { Link, useLocation } from "react-router"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { findPagePosition } from "@/lib/navigation"
import { cn } from "@/lib/utils"

// One footer arrow. Between job pages (Estimate / Planning / Execution) it
// keeps the job that's open; filters like ?unit=3 are kept too.
function PageArrow({ page, direction, search }) {
  const isNext = direction === "next"
  const Icon = isNext ? ChevronRight : ChevronLeft

  return (
    <Link
      to={`${page.href}${search}`}
      aria-label={`${isNext ? "Next" : "Previous"} page: ${page.label}`}
      className={cn(
        buttonVariants({ variant: "ghost" }),
        "h-auto gap-2 py-1.5",
        isNext ? "flex-row-reverse pr-1.5 text-right" : "pl-1.5 text-left"
      )}
    >
      <Icon className="size-5 text-primary" />
      <span className="hidden flex-col sm:flex">
        <span className="text-xs font-normal text-muted-foreground">{isNext ? "Next" : "Previous"}</span>
        <span className="font-heading text-sm font-bold">{page.label}</span>
      </span>
    </Link>
  )
}

// The logo footer. On pages that belong to a section with several pages it
// adds arrows to step between them.
export function AppFooter() {
  const { pathname, search } = useLocation()
  const position = findPagePosition(pathname)

  return (
    <footer className="border-t border-border print:hidden">
      <div className="mx-auto grid max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 py-6 md:px-10">
        <div className="justify-self-start">
          {position?.previous && <PageArrow page={position.previous} direction="previous" search={search} />}
        </div>

        <img src="/AxiomLogo.svg" alt="Axiom" className="h-10 opacity-70" />

        <div className="justify-self-end">
          {position?.next && <PageArrow page={position.next} direction="next" search={search} />}
        </div>
      </div>
    </footer>
  )
}
