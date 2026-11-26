import { useState } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

// A text or number box inside a table that saves when you leave it (or press
// Enter). onSave(newValue) should send the change to the server and resolve
// when done; the box keeps showing what was typed until the new value comes
// back, so nothing flickers.
export function InlineField({ value, onSave, type = "text", label, className, ...props }) {
  const [draft, setDraft] = useState(null) // null = showing the saved value
  const [shownValue, setShownValue] = useState(value)

  // A new value arrived from the server: stop showing the draft.
  if (value !== shownValue) {
    setShownValue(value)
    setDraft(null)
  }

  async function commit() {
    if (draft === null) return
    const next = type === "number" ? Number(draft) || 0 : draft.trim()
    const current = type === "number" ? Number(value) || 0 : String(value ?? "")
    if (next === current) {
      setDraft(null)
      return
    }
    try {
      await onSave(next)
    } catch {
      setDraft(null) // the caller shows the error; go back to the saved value
    }
  }

  return (
    <Input
      type={type}
      aria-label={label}
      step={type === "number" ? "any" : undefined}
      value={draft ?? (value ?? "")}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur()
        if (e.key === "Escape") setDraft(null)
      }}
      className={cn(type === "number" && "text-right tabular-nums", className)}
      {...props}
    />
  )
}
