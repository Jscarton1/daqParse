import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronsUpDown, Search } from "lucide-react"
import { cn } from "@/lib/utils"

const POPUP_HEIGHT = 310 // search box + the list's max height, roughly
const MIN_WIDTH = 256

// Where the list goes: under the trigger, or above it when there isn't room
// below. It's fixed to the window (drawn in document.body), so cards with
// overflow-hidden and scrolling tables can't cut it off.
function popupPosition(trigger) {
  const rect = trigger.getBoundingClientRect()
  const width = Math.max(rect.width, MIN_WIDTH)
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const below = window.innerHeight - rect.bottom
  if (below < POPUP_HEIGHT && rect.top > below) {
    return { left, width, bottom: window.innerHeight - rect.top + 4, maxHeight: rect.top - 12 }
  }
  return { left, width, top: rect.bottom + 4, maxHeight: below - 12 }
}

// A dropdown with a search box. Type to narrow the list; arrow keys and Enter
// pick an option; Escape closes it.
//
//   <Combobox
//     options={[{ value: 5, label: "B26.001 · Example Job", description: "Southeast" }]}
//     value={jobId}
//     onChange={setJobId}
//     placeholder="Choose a job"
//     allLabel="All jobs"        // optional extra first option meaning "none"
//   />
//
// Only the options passed in can be picked, so filter the list before passing
// it (e.g. only the jobs of the chosen business unit).
export function Combobox({
  options,
  value,
  onChange,
  placeholder = "Choose…",
  searchPlaceholder = "Search…",
  emptyText = "Nothing matches.",
  allLabel,
  disabled = false,
  id,
  className,
  "aria-label": ariaLabel,
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(null)
  const [query, setQuery] = useState("")
  const [highlight, setHighlight] = useState(0)
  const rootRef = useRef(null)
  const popupRef = useRef(null)
  const listRef = useRef(null)
  const triggerRef = useRef(null)
  const listId = useId()

  const allOptions = allLabel ? [{ value: "", label: allLabel }, ...options] : options
  const selected = allOptions.find((option) => String(option.value) === String(value ?? ""))
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = allOptions.filter((option) => {
    const text = `${option.label} ${option.description ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })

  // Close when clicking anywhere else on the page; follow the trigger when
  // the page or a table scrolls, or the window resizes.
  useEffect(() => {
    if (!open) return
    function handlePointerDown(event) {
      if (!rootRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) setOpen(false)
    }
    function handleMove(event) {
      if (popupRef.current?.contains(event.target)) return // the list's own scrolling
      if (triggerRef.current) setPosition(popupPosition(triggerRef.current))
    }
    document.addEventListener("pointerdown", handlePointerDown)
    window.addEventListener("scroll", handleMove, true)
    window.addEventListener("resize", handleMove)
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      window.removeEventListener("scroll", handleMove, true)
      window.removeEventListener("resize", handleMove)
    }
  }, [open])

  function openList() {
    if (disabled) return
    setQuery("")
    setHighlight(Math.max(0, allOptions.findIndex((option) => option === selected)))
    setPosition(popupPosition(triggerRef.current))
    setOpen(true)
  }

  function choose(option) {
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  function moveHighlight(index) {
    const next = Math.min(Math.max(index, 0), matches.length - 1)
    setHighlight(next)
    listRef.current?.children[next]?.scrollIntoView({ block: "nearest" })
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      moveHighlight(highlight + 1)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      moveHighlight(highlight - 1)
    } else if (event.key === "Enter") {
      event.preventDefault()
      if (matches[highlight]) choose(matches[highlight])
    } else if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (event.key === "Tab") {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={cn("relative w-full min-w-0", className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault()
            openList()
          }
        }}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
      </button>

      {open && position && createPortal(
        <div
          ref={popupRef}
          style={{ position: "fixed", left: position.left, width: position.width, top: position.top, bottom: position.bottom }}
          className="z-50 flex flex-col overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-2.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={matches[highlight] ? `${listId}-${highlight}` : undefined}
              aria-autocomplete="list"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setHighlight(0)
              }}
              onKeyDown={handleKeyDown}
              placeholder={searchPlaceholder}
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            style={{ maxHeight: Math.max(120, Math.min(256, position.maxHeight - 40)) }}
            className="overflow-y-auto p-1"
          >
            {matches.length === 0 && <li className="px-2 py-3 text-center text-sm text-muted-foreground">{emptyText}</li>}
            {matches.map((option, index) => {
              const isSelected = option === selected
              return (
                <li
                  key={String(option.value)}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  onPointerMove={() => setHighlight(index)}
                  onClick={() => choose(option)}
                  className={cn(
                    "flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm",
                    index === highlight && "bg-accent text-accent-foreground"
                  )}
                >
                  <Check className={cn("mt-0.5 size-3.5 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.description && (
                      <span className="block truncate text-xs text-muted-foreground">{option.description}</span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>,
        document.body
      )}
    </div>
  )
}
