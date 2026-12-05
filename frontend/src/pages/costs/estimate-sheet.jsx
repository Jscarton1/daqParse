import { useRef, useState } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CATEGORIES, lineTotal, parseNumber } from "@/lib/costs/estimate-math"
import { cn } from "@/lib/utils"

// The estimate lines as a spreadsheet, laid out like the Excel estimate:
// description, units and quantity, the five unit costs, then the five
// extensions (worked out, so they can't be typed over), the line total,
// man-hours and a note.
//
// Working it is like Excel:
//   click or arrow keys    pick a cell (Shift extends the selection, or drag)
//   type                   replace the cell; Enter / Tab saves and moves on
//   F2 or double-click     edit what's in the cell; Esc cancels
//   Delete                 clear the selected cells
//   Ctrl+C / X / V         copy, cut and paste, also to and from Excel
//   Ctrl+Z / Ctrl+Y        undo / redo
//   =12*8                  a number cell can be a small calculation
//
// Every change goes to onEdit(lineId, changes) straight away; the page shows
// it at once and saves it in the background.
const COLUMNS = [
  { key: "description", label: "Description", type: "text", width: 260, max: 255 },
  { key: "detail", label: "Detail", type: "text", width: 150, max: 255 },
  { key: "unit", label: "Units", type: "text", width: 70, max: 20 },
  { key: "quantity", label: "Quantity", type: "number", width: 90, digits: 2 },
  ...CATEGORIES.map(({ key, label }) => ({ key: `${key}_unit`, label, type: "number", width: 96, money: true, group: "unit" })),
  ...CATEGORIES.map(({ key, label }) => ({ key, label, type: "number", width: 108, money: true, readOnly: true, group: "ext" })),
  { key: "total", label: "Total", type: "number", width: 116, money: true, readOnly: true },
  { key: "budget_mh", label: "MH", type: "number", width: 64, digits: 0, readOnly: true },
  { key: "note", label: "Note", type: "text", width: 220, max: 255 },
]
const LAST_COL = COLUMNS.length - 1
const GUTTER = 44 // the row-number column, px
// The frozen description column needs a solid colour that matches a striped row.
const STRIPED_CARD = "bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))]"

const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plain = (digits) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits })

function cellValue(line, column) {
  return column.key === "total" ? lineTotal(line) : line[column.key]
}

// How a cell looks when it isn't being edited. Zeros are left blank, as in the sheet.
function shown(line, column) {
  const value = cellValue(line, column)
  if (column.type === "text") return value ?? ""
  if (!value) return ""
  return column.money ? money.format(value) : plain(column.digits ?? 2).format(value)
}

// What goes into the edit box or the clipboard: the plain value.
function raw(line, column) {
  const value = cellValue(line, column)
  if (column.type === "text") return value ?? ""
  return value ? String(Math.round(value * 1e6) / 1e6) : ""
}

function groupBySection(lines) {
  const sections = []
  for (const line of lines) {
    const name = line.section || ""
    let section = sections.find((item) => item.name === name)
    if (!section) sections.push((section = { name, lines: [] }))
    section.lines.push(line)
  }
  return sections
}

export function EstimateSheet({ lines, totals, settings, onEdit, onAddLine, onDeleteLine, onRenameSection }) {
  const sections = groupBySection(lines)
  const rows = sections.flatMap((section) => section.lines) // the order the arrow keys follow
  const rowOf = (id) => rows.findIndex((line) => line.id === id)

  // The selection is kept by line id, so adding or removing rows doesn't move it.
  const [anchor, setAnchor] = useState(null) // { id, col }: where a range selection started
  const [focus, setFocus] = useState(null) // { id, col }: the active cell
  const [editing, setEditing] = useState(null) // { id, col, text, mode: "enter" | "edit" }
  const [history, setHistory] = useState({ undo: [], redo: [] })
  const [message, setMessage] = useState(null)
  const [renaming, setRenaming] = useState(null) // { name, text }
  const [newSection, setNewSection] = useState("")
  const [wantFocus, setWantFocus] = useState(null) // a just-added line to start typing in
  const containerRef = useRef(null)
  const finishedEdit = useRef(null) // the last edit saved or cancelled, so closing its box doesn't save it twice
  const dragging = useRef(false)

  // A newly added line: select its description and start typing in it.
  // (Done while drawing, as soon as the line shows up in the list.)
  if (wantFocus != null && rowOf(wantFocus) >= 0) {
    const cell = { id: wantFocus, col: 0 }
    setWantFocus(null)
    setAnchor(cell)
    setFocus(cell)
    setEditing({ ...cell, text: "", mode: "enter" })
  }

  const focusRow = focus ? rowOf(focus.id) : -1
  const anchorRow = anchor ? rowOf(anchor.id) : -1
  const range =
    focusRow >= 0
      ? {
          top: Math.min(focusRow, anchorRow >= 0 ? anchorRow : focusRow),
          bottom: Math.max(focusRow, anchorRow >= 0 ? anchorRow : focusRow),
          left: Math.min(focus.col, anchorRow >= 0 ? anchor.col : focus.col),
          right: Math.max(focus.col, anchorRow >= 0 ? anchor.col : focus.col),
        }
      : null
  const inRange = (row, col) => range && row >= range.top && row <= range.bottom && col >= range.left && col <= range.right

  // ---- Changing values ----

  // changes: [{ id, field, value }]. Grouped per line, recorded for undo, sent to onEdit.
  function apply(changes) {
    const byLine = new Map()
    for (const { id, field, value } of changes) {
      const line = rows.find((item) => item.id === id)
      if (!line || Object.is(line[field], value)) continue
      const entry = byLine.get(id) ?? { id, before: {}, after: {} }
      entry.before[field] = line[field]
      entry.after[field] = value
      byLine.set(id, entry)
    }
    const items = [...byLine.values()]
    if (!items.length) return
    items.forEach((item) => onEdit(item.id, item.after))
    setHistory((current) => ({ undo: [...current.undo.slice(-99), items], redo: [] }))
  }

  function undo() {
    const items = history.undo.at(-1)
    if (!items) return
    items.forEach((item) => onEdit(item.id, item.before))
    setHistory((current) => ({ undo: current.undo.slice(0, -1), redo: [...current.redo, items] }))
  }

  function redo() {
    const items = history.redo.at(-1)
    if (!items) return
    items.forEach((item) => onEdit(item.id, item.after))
    setHistory((current) => ({ undo: [...current.undo, items], redo: current.redo.slice(0, -1) }))
  }

  // Text from the keyboard or clipboard as a cell value; null if a number cell gets text.
  function toValue(column, text) {
    if (column.type === "text") return String(text).slice(0, column.max)
    const number = parseNumber(text)
    if (number === null) setMessage(`"${text}" isn't a number. Type digits, or a calculation like =12*8.`)
    return number
  }

  // ---- Selecting ----

  function scrollToCell(id, col) {
    containerRef.current?.querySelector(`[data-cell="${id}:${col}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  function select(row, col, extend = false) {
    if (!rows.length) return
    const line = rows[Math.min(Math.max(row, 0), rows.length - 1)]
    const cell = { id: line.id, col: Math.min(Math.max(col, 0), LAST_COL) }
    setFocus(cell)
    if (!extend || !anchor) setAnchor(cell)
    setMessage(null)
    scrollToCell(cell.id, cell.col)
  }

  function move(rowStep, colStep, extend = false) {
    if (focusRow < 0) return select(0, 0)
    select(focusRow + rowStep, focus.col + colStep, extend)
  }

  // ---- Editing a cell ----

  function startEdit(mode, text) {
    if (focusRow < 0 || COLUMNS[focus.col].readOnly) return
    setEditing({ ...focus, text: text ?? raw(rows[focusRow], COLUMNS[focus.col]), mode })
    setAnchor(focus)
  }

  // Saves the edit box. step: where to move afterwards ([rows, cols]) or null to stay.
  function commit(step) {
    const edit = editing
    if (!edit || finishedEdit.current === edit) return
    const column = COLUMNS[edit.col]
    const value = toValue(column, edit.text)
    if (value === null) return // keep the box open so it can be fixed
    finishedEdit.current = edit
    setEditing(null)
    apply([{ id: edit.id, field: column.key, value }])
    if (step) select(rowOf(edit.id) + step[0], edit.col + step[1])
    containerRef.current?.focus({ preventScroll: true })
  }

  function cancel() {
    finishedEdit.current = editing
    setEditing(null)
    setMessage(null)
    containerRef.current?.focus({ preventScroll: true })
  }

  function handleEditorKeyDown(event) {
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    if (event.key === "Enter") {
      event.preventDefault()
      commit(event.shiftKey ? [-1, 0] : [1, 0])
    } else if (event.key === "Tab") {
      event.preventDefault()
      commit([0, event.shiftKey ? -1 : 1])
    } else if (event.key === "Escape") {
      event.preventDefault()
      cancel()
    } else if (arrows[event.key] && editing?.mode === "enter") {
      // Started by typing: arrows save and move, as in Excel. After F2 they move the cursor.
      event.preventDefault()
      commit(arrows[event.key])
    }
    event.stopPropagation() // the grid's own keys don't apply inside the box
  }

  // ---- Keys on the grid ----

  function rangeCells() {
    const cells = []
    if (!range) return cells
    for (let row = range.top; row <= range.bottom; row++)
      for (let col = range.left; col <= range.right; col++) cells.push({ line: rows[row], column: COLUMNS[col] })
    return cells
  }

  function clearRange() {
    apply(
      rangeCells()
        .filter(({ column }) => !column.readOnly)
        .map(({ line, column }) => ({ id: line.id, field: column.key, value: column.type === "text" ? "" : 0 }))
    )
  }

  function handleKeyDown(event) {
    if (editing || renaming) return
    const ctrl = event.ctrlKey || event.metaKey
    const key = event.key
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }

    if (ctrl && key.toLowerCase() === "z") {
      event.preventDefault()
      event.shiftKey ? redo() : undo()
    } else if (ctrl && key.toLowerCase() === "y") {
      event.preventDefault()
      redo()
    } else if (ctrl && key.toLowerCase() === "a") {
      event.preventDefault()
      if (rows.length) {
        setAnchor({ id: rows[0].id, col: 0 })
        setFocus({ id: rows.at(-1).id, col: LAST_COL })
      }
    } else if (arrows[key]) {
      event.preventDefault()
      const [rowStep, colStep] = arrows[key]
      if (ctrl) {
        // Ctrl+arrow jumps to the edge, like Excel.
        select(rowStep ? (rowStep < 0 ? 0 : rows.length - 1) : focusRow, colStep ? (colStep < 0 ? 0 : LAST_COL) : focus?.col ?? 0, event.shiftKey)
      } else {
        move(rowStep, colStep, event.shiftKey)
      }
    } else if (key === "Tab") {
      event.preventDefault()
      move(0, event.shiftKey ? -1 : 1)
    } else if (key === "Enter") {
      event.preventDefault()
      move(event.shiftKey ? -1 : 1, 0)
    } else if (key === "Home" || key === "End") {
      event.preventDefault()
      select(ctrl ? (key === "Home" ? 0 : rows.length - 1) : focusRow, key === "Home" ? 0 : LAST_COL)
    } else if (key === "F2") {
      event.preventDefault()
      startEdit("edit")
    } else if (key === "Delete") {
      event.preventDefault()
      clearRange()
    } else if (key === "Backspace") {
      event.preventDefault()
      startEdit("enter", "")
    } else if (key === "Escape") {
      setAnchor(focus)
    } else if (key.length === 1 && !ctrl && !event.altKey) {
      event.preventDefault()
      startEdit("enter", key)
    }
  }

  // ---- Clipboard (works with Excel: tab-separated rows) ----

  function handleCopy(event, cut = false) {
    if (editing || renaming || !range) return
    event.preventDefault()
    const text = []
    for (let row = range.top; row <= range.bottom; row++) {
      const cells = []
      for (let col = range.left; col <= range.right; col++) cells.push(raw(rows[row], COLUMNS[col]))
      text.push(cells.join("\t"))
    }
    event.clipboardData.setData("text/plain", text.join("\n"))
    if (cut) clearRange()
  }

  function handlePaste(event) {
    if (editing || renaming || !range) return
    event.preventDefault()
    const block = event.clipboardData
      .getData("text/plain")
      .replace(/\r\n?/g, "\n")
      .replace(/\n$/, "")
      .split("\n")
      .map((row) => row.split("\t"))
    const changes = []
    const add = (row, col, text) => {
      const line = rows[row]
      const column = COLUMNS[col]
      if (!line || !column || column.readOnly) return
      const value = toValue(column, text)
      if (value !== null) changes.push({ id: line.id, field: column.key, value })
    }
    if (block.length === 1 && block[0].length === 1) {
      // One value pasted over a selection fills the whole selection.
      for (let row = range.top; row <= range.bottom; row++) for (let col = range.left; col <= range.right; col++) add(row, col, block[0][0])
    } else {
      block.forEach((cells, r) => cells.forEach((text, c) => add(range.top + r, range.left + c, text)))
    }
    apply(changes)
  }

  // ---- Rows and sections ----

  async function addLine(section) {
    containerRef.current?.focus({ preventScroll: true })
    const created = await onAddLine(section)
    if (created) setWantFocus(created.id)
  }

  function finishRename() {
    if (!renaming) return
    const text = renaming.text.trim()
    if (text !== renaming.name) onRenameSection(renaming.name, text)
    setRenaming(null)
  }

  // ---- Drawing ----

  const stickyHead = "sticky top-0 z-20 bg-muted"
  const gutterCell = "sticky left-0 z-10 border-r border-b border-border bg-muted text-center text-[11px] text-muted-foreground"
  const descriptionLeft = { left: GUTTER }
  const totalCol = COLUMNS.findIndex((column) => column.key === "total")
  const mhCol = COLUMNS.findIndex((column) => column.key === "budget_mh")

  function sumRow(label, values, { strong = false, mh } = {}) {
    return (
      <tr className={cn(strong ? "font-semibold" : "font-medium")}>
        <td className={gutterCell} />
        <td className="sticky z-10 border-b border-border bg-card px-2 py-1 text-right whitespace-nowrap" style={descriptionLeft} colSpan={1}>
          {label}
        </td>
        {COLUMNS.slice(1).map((column, index) => {
          const value = column.key === "total" ? values.total : column.key === "budget_mh" ? mh : column.group === "ext" ? values[column.key] : null
          return (
            <td key={column.key} className="border-b border-border px-2 py-1 text-right whitespace-nowrap tabular-nums">
              {value ? (index + 1 === mhCol ? plain(0).format(value) : money.format(value)) : ""}
            </td>
          )
        })}
      </tr>
    )
  }

  function summaryRow(label, value, { strong = false } = {}) {
    return (
      <tr key={label} className={cn(strong && "font-heading text-sm font-bold")}>
        <td className={gutterCell} />
        <td className="sticky z-10 border-b border-border bg-card px-2 py-1 text-right whitespace-nowrap" style={descriptionLeft}>
          {label}
        </td>
        <td colSpan={totalCol - 1} className="border-b border-border bg-card" />
        <td className="border-b border-border bg-card px-2 py-1 text-right whitespace-nowrap tabular-nums">{money.format(value)}</td>
        <td colSpan={COLUMNS.length - totalCol - 1} className="border-b border-border bg-card" />
      </tr>
    )
  }

  const pct = (value) => `${Math.round(value * 1000) / 1000}%`

  // The bottom line, always in view above the grid (the grid is wider than the screen).
  const strip = [
    ["Sub-total", Object.values(totals.subtotals).reduce((sum, value) => sum + value, 0)],
    ["Total cost", totals.total_cost],
    ["Margin", totals.margin],
    ["Total bid", totals.total_bid],
  ]

  return (
    <div className="grid gap-2">
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {strip.map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={cn("tabular-nums", label === "Total bid" ? "font-heading font-bold" : "font-medium")}>
              ${money.format(value)}
            </dd>
          </div>
        ))}
      </dl>
      <div
        ref={containerRef}
        tabIndex={0}
        role="grid"
        aria-label="Estimate lines. Arrow keys move, type to change a cell, Enter saves."
        aria-rowcount={rows.length}
        onKeyDown={handleKeyDown}
        onCopy={(event) => handleCopy(event)}
        onCut={(event) => handleCopy(event, true)}
        onPaste={handlePaste}
        onPointerUp={() => (dragging.current = false)}
        className="max-h-[70vh] overflow-auto rounded-lg ring-1 ring-foreground/15 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <table
          className="table-fixed border-separate border-spacing-0 text-xs select-none"
          style={{ width: GUTTER + COLUMNS.reduce((sum, column) => sum + column.width, 0) }}
        >
          <colgroup>
            <col style={{ width: GUTTER }} />
            {COLUMNS.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="h-6">
              <th className={cn(stickyHead, "left-0 z-30 border-r border-border")} />
              <th className={cn(stickyHead, "z-30")} style={descriptionLeft} />
              <th className={stickyHead} colSpan={3} />
              <th className={cn(stickyHead, "border-l border-border bg-sky-100 text-[10px] tracking-wide text-sky-900 dark:bg-sky-950 dark:text-sky-200")} colSpan={5}>
                UNIT COSTS
              </th>
              <th className={cn(stickyHead, "border-l border-border bg-emerald-100 text-[10px] tracking-wide text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200")} colSpan={5}>
                EXTENSIONS
              </th>
              <th className={cn(stickyHead, "border-l border-border")} colSpan={3} />
            </tr>
            <tr className="h-7">
              <th className={cn(stickyHead, "top-6 left-0 z-30 border-r border-b border-border")} />
              {COLUMNS.map((column, col) => (
                <th
                  key={column.key}
                  scope="col"
                  style={col === 0 ? descriptionLeft : undefined}
                  className={cn(
                    stickyHead,
                    "top-6 border-b border-border px-2 font-medium whitespace-nowrap",
                    col === 0 && "z-30",
                    column.type === "number" ? "text-right" : "text-left",
                    (column.key === "labor_unit" || column.key === "labor" || column.key === "total") && "border-l"
                  )}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length + 1} className="px-3 py-6 text-center text-muted-foreground">
                  No lines yet. Add a section below to start.
                </td>
              </tr>
            )}
            {sections.map((section) => {
              const subtotals = Object.fromEntries(CATEGORIES.map(({ key }) => [key, section.lines.reduce((sum, line) => sum + (line[key] || 0), 0)]))
              const sectionTotal = Object.values(subtotals).reduce((sum, value) => sum + value, 0)
              return [
                <tr key={`head-${section.name}`} className="h-9 bg-primary/15">
                  <td colSpan={COLUMNS.length + 1} className="border-b border-l-4 border-b-border border-l-primary px-0">
                    <div className="sticky left-0 inline-flex items-center gap-2 px-2">
                      {renaming?.name === section.name ? (
                        <Input
                          autoFocus
                          aria-label="Section name"
                          className="h-6 w-56 text-xs"
                          value={renaming.text}
                          onChange={(event) => setRenaming({ ...renaming, text: event.target.value })}
                          onBlur={finishRename}
                          onKeyDown={(event) => {
                            event.stopPropagation()
                            if (event.key === "Enter") finishRename()
                            if (event.key === "Escape") setRenaming(null)
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          title="Double-click to rename"
                          onDoubleClick={() => setRenaming({ name: section.name, text: section.name })}
                          className="font-heading text-xs font-bold tracking-wide uppercase"
                        >
                          {section.name || "General"}
                        </button>
                      )}
                      <Button variant="ghost" size="xs" onClick={() => addLine(section.name)} className="print:hidden">
                        <Plus />
                        Line
                      </Button>
                    </div>
                  </td>
                </tr>,
                ...section.lines.map((line) => {
                  const row = rowOf(line.id)
                  const rowNumber = row + 1 // rows run in the order they're drawn
                  const rowSelected = range && row >= range.top && row <= range.bottom
                  const striped = row % 2 === 1
                  return (
                    <tr key={line.id} className={cn("group h-8", striped && "bg-muted/40")} aria-rowindex={row + 1}>
                      <td className={cn(gutterCell, rowSelected && "bg-primary/15 text-foreground")}>
                        <span className="group-hover:hidden">{rowNumber}</span>
                        <button
                          type="button"
                          aria-label={`Delete row ${rowNumber}${line.description ? `, ${line.description}` : ""}`}
                          onClick={() => onDeleteLine(line)}
                          className="hidden w-full items-center justify-center text-muted-foreground group-hover:flex hover:text-destructive"
                        >
                          <X className="size-3.5" />
                        </button>
                      </td>
                      {COLUMNS.map((column, col) => {
                        const isFocus = focus?.id === line.id && focus.col === col
                        const isEditing = editing?.id === line.id && editing.col === col
                        return (
                          <td
                            key={column.key}
                            role="gridcell"
                            aria-selected={inRange(row, col) || undefined}
                            aria-readonly={column.readOnly || undefined}
                            data-cell={`${line.id}:${col}`}
                            style={col === 0 ? descriptionLeft : undefined}
                            onPointerDown={(event) => {
                              if (event.button !== 0 || isEditing) return
                              select(row, col, event.shiftKey)
                              dragging.current = true
                            }}
                            onPointerEnter={(event) => dragging.current && event.buttons === 1 && select(row, col, true)}
                            onDoubleClick={() => startEdit("edit")}
                            className={cn(
                              "relative scroll-mt-14 overflow-hidden border-b border-border px-2 text-ellipsis whitespace-nowrap",
                              col === 0 ? cn("sticky z-10", striped ? STRIPED_CARD : "bg-card") : "scroll-ml-80",
                              column.type === "number" && "text-right tabular-nums",
                              column.group === "unit" && "bg-sky-50/70 dark:bg-sky-950/25",
                              column.group === "ext" && "bg-emerald-50/70 text-muted-foreground dark:bg-emerald-950/25",
                              column.readOnly && column.group !== "ext" && "bg-muted/40 text-muted-foreground",
                              column.key === "total" && "font-medium text-foreground",
                              (column.key === "labor_unit" || column.key === "labor" || column.key === "total") && "border-l",
                              inRange(row, col) && "bg-primary/10",
                              isFocus && "outline-2 -outline-offset-2 outline-primary"
                            )}
                            title={column.type === "text" ? line[column.key] : undefined}
                          >
                            {isEditing ? (
                              <input
                                autoFocus
                                aria-label={column.label}
                                value={editing.text}
                                onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                                // Start with the cursor after the text, as in Excel.
                                onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
                                onKeyDown={handleEditorKeyDown}
                                onBlur={() => commit(null)}
                                className={cn(
                                  "absolute inset-0 w-full bg-card px-2 text-xs outline-2 -outline-offset-2 outline-primary",
                                  column.type === "number" && "text-right"
                                )}
                              />
                            ) : (
                              shown(line, column)
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                }),
                <tr key={`sub-${section.name}`} className="bg-muted/70 font-medium text-muted-foreground">
                  <td className={gutterCell} />
                  <td className="sticky z-10 overflow-hidden border-b border-border bg-muted px-2 py-1.5 text-right text-ellipsis whitespace-nowrap" style={descriptionLeft}>
                    {section.name || "General"} subtotal
                  </td>
                  <td colSpan={8} className="border-b border-border" />
                  {CATEGORIES.map(({ key }) => (
                    <td key={key} className={cn("border-b border-border px-2 py-1 text-right tabular-nums", key === "labor" && "border-l")}>
                      {subtotals[key] ? money.format(subtotals[key]) : ""}
                    </td>
                  ))}
                  <td className="border-b border-l border-border px-2 py-1 text-right font-medium text-foreground tabular-nums">
                    {money.format(sectionTotal)}
                  </td>
                  <td colSpan={2} className="border-b border-border" />
                </tr>,
              ]
            })}
          </tbody>

          <tfoot>
            {sumRow("SUB-TOTAL", { ...totals.subtotals, equipment: totals.subtotals.equipment - totals.company_equipment, total: Object.values(totals.subtotals).reduce((sum, value) => sum + value, 0) - totals.company_equipment }, { strong: true, mh: totals.budget_mh })}
            {totals.company_equipment > 0 && summaryRow("Company equipment", totals.company_equipment)}
            {summaryRow(`Labor mark-up (${pct(settings.labor_markup * 100)})`, totals.labor_markup)}
            {summaryRow(`Sales tax on material (${pct(settings.sales_tax_pct)})`, totals.sales_tax)}
            {summaryRow("TOTAL COST", totals.total_cost, { strong: true })}
            {summaryRow(`Margin (${pct(settings.margin_pct)})`, totals.margin)}
            {totals.bond > 0 && summaryRow(`Bond (${pct(settings.bond_pct)})`, totals.bond)}
            {summaryRow("TOTAL BID", totals.total_bid, { strong: true })}
          </tfoot>
        </table>
      </div>

      {message && <p className="text-xs text-destructive">{message}</p>}

      <form
        className="flex flex-wrap items-center gap-2 print:hidden"
        onSubmit={(event) => {
          event.preventDefault()
          if (newSection.trim()) addLine(newSection.trim())
          setNewSection("")
        }}
      >
        <Input
          aria-label="New section name"
          placeholder="New section, e.g. TRUCKING"
          className="h-7 w-56 text-xs"
          value={newSection}
          onChange={(event) => setNewSection(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!newSection.trim()}>
          <Plus />
          Add section
        </Button>
        <p className="text-xs text-muted-foreground">
          Click a cell and type. Enter or Tab saves, Esc cancels, F2 or double-click edits what's there. Delete clears, Ctrl+C /
          Ctrl+V copy and paste (also with Excel), Ctrl+Z undoes. Start a number with = to calculate, e.g. =12*8.
        </p>
      </form>
    </div>
  )
}
