// Estimate arithmetic, done in the browser so the sheet updates as you type.
// It follows the server exactly (backend/costs/serializers.py and reports.py),
// so what you see is what gets saved.

// label: short column heading; name: full name in the totals.
export const CATEGORIES = [
  { key: "labor", label: "Labor", name: "Labor" },
  { key: "material", label: "Mat'l", name: "Material" },
  { key: "equipment", label: "Equip", name: "Equipment" },
  { key: "sub", label: "Sub", name: "Subcontract" },
  { key: "misc", label: "Misc", name: "Misc." },
]

// Changing one of these recalculates a line's extensions and man-hours.
const INPUTS = ["quantity", "unit", ...CATEGORIES.map(({ key }) => `${key}_unit`)]

// The crew's paid hours per day, from the crew table of the sheet.
export function crewHours(estimate) {
  return estimate.crew.reduce((sum, member) => sum + (member.reg_hours || 0) + (member.ot_hours || 0), 0)
}

// A line with unsaved changes applied. Once quantity, unit or a unit cost is
// changed, each extension becomes quantity × unit cost and crew-days of labor
// get man-hours (days × crew hours per day), the same as the server does.
// Lines nobody has edited keep the figures from the spreadsheet.
export function applyLineChanges(line, changes, hoursPerDay) {
  if (!changes) return line
  const next = { ...line, ...changes }
  if (INPUTS.some((field) => field in changes)) {
    for (const { key } of CATEGORIES) next[key] = next.quantity * next[`${key}_unit`]
    const isCrewDays = ["DAY", "DAYS"].includes(String(next.unit).toUpperCase()) && next.labor_unit > 0
    next.budget_mh = isCrewDays ? next.quantity * hoursPerDay : 0
  }
  return next
}

// A line's amount: the sum of its five extensions.
export function lineTotal(line) {
  return CATEGORIES.reduce((sum, { key }) => sum + (line[key] || 0), 0)
}

// The bottom of the sheet: subtotals, labor mark-up, tax on material, margin,
// bond and the bid. settings: { labor_markup (0.25 = 25%), sales_tax_pct,
// margin_pct, bond_pct }. companyEquipment: total of the equipment list.
export function estimateTotals(lines, settings, companyEquipment = 0) {
  const subtotals = Object.fromEntries(CATEGORIES.map(({ key }) => [key, lines.reduce((sum, line) => sum + (line[key] || 0), 0)]))
  subtotals.equipment += companyEquipment

  const laborMarkup = subtotals.labor * settings.labor_markup
  const salesTax = (subtotals.material * settings.sales_tax_pct) / 100
  const totalCost = Object.values(subtotals).reduce((sum, value) => sum + value, 0) + laborMarkup + salesTax
  const marginRate = settings.margin_pct / 100
  const withMargin = marginRate < 1 ? totalCost / (1 - marginRate) : totalCost
  const bond = (withMargin * settings.bond_pct) / 100

  return {
    subtotals,
    company_equipment: companyEquipment,
    labor_markup: laborMarkup,
    sales_tax: salesTax,
    total_cost: totalCost,
    margin: withMargin - totalCost,
    bond,
    total_bid: withMargin + bond,
    budget_mh: lines.reduce((sum, line) => sum + (line.budget_mh || 0), 0),
  }
}

// What a typed cell means as a number: "1,250.50", "$12", "-3" or a simple
// formula like "=12*8+4" (+ - * / and brackets). null if it isn't a number.
export function parseNumber(text) {
  const raw = String(text ?? "").trim()
  if (raw === "") return 0
  if (raw.startsWith("=")) return evaluate(raw.slice(1))
  const cleaned = raw.replace(/[$,\s]/g, "")
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null
  return Number(cleaned)
}

// A tiny calculator for "=" formulas. Only numbers, + - * / and brackets, so
// nothing typed into a cell can run code.
function evaluate(expression) {
  const tokens = expression.replace(/[$,\s]/g, "").match(/\d+\.?\d*|\.\d+|[-+*/()]/g)
  if (!tokens || tokens.join("") !== expression.replace(/[$,\s]/g, "")) return null
  let position = 0
  const peek = () => tokens[position]
  const take = () => tokens[position++]

  function sum() {
    let value = product()
    while (peek() === "+" || peek() === "-") value = take() === "+" ? value + product() : value - product()
    return value
  }
  function product() {
    let value = factor()
    while (peek() === "*" || peek() === "/") value = take() === "*" ? value * factor() : value / factor()
    return value
  }
  function factor() {
    const token = take()
    if (token === "-") return -factor()
    if (token === "+") return factor()
    if (token === "(") {
      const value = sum()
      if (take() !== ")") throw new Error("missing )")
      return value
    }
    const number = Number(token)
    if (Number.isNaN(number)) throw new Error("not a number")
    return number
  }

  try {
    const value = sum()
    return position === tokens.length && Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}
