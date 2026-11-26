import { cn } from "@/lib/utils"

// The little box that appears over a bar on hover or keyboard focus.
// Its parent needs the classes "group relative". The value comes first and
// bold; the label and detail follow in quieter text.
export function ChartTooltip({ value, label, detail, className }) {
  return (
    <div
      role="tooltip"
      className={cn(
        "pointer-events-none absolute bottom-full z-10 mb-1.5 hidden w-max max-w-56 rounded-md bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 group-hover:block group-focus-visible:block",
        className
      )}
    >
      <p className="font-semibold tabular-nums">{value}</p>
      <p className="text-muted-foreground">{label}</p>
      {detail && <p className="text-muted-foreground">{detail}</p>}
    </div>
  )
}
