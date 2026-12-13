// Dates are passed around as "YYYY-MM-DD" text (the format <input type="date">
// uses). Text in that format sorts and compares correctly, e.g.
// "2026-03-02" < "2026-11-22", so no Date objects are needed for filtering.

export function toISODate(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function parseISODate(iso) {
  const [year, month, day] = iso.split("-").map(Number)
  return new Date(year, month - 1, day)
}

export function todayISO() {
  return toISODate(new Date())
}

export function addDays(iso, days) {
  const date = parseISODate(iso)
  date.setDate(date.getDate() + days)
  return toISODate(date)
}

export function daysBetween(fromISO, toISO) {
  return Math.round((parseISODate(toISO) - parseISODate(fromISO)) / 86_400_000)
}

export function isWeekend(iso) {
  const day = parseISODate(iso).getDay()
  return day === 0 || day === 6
}

export function startOfMonth(iso) {
  return `${iso.slice(0, 7)}-01`
}

export function startOfYear(iso) {
  return `${iso.slice(0, 4)}-01-01`
}

// "2026-11" minus 11 months -> "2025-12"
export function addMonths(monthKey, months) {
  const [year, month] = monthKey.split("-").map(Number)
  const date = new Date(year, month - 1 + months, 1)
  return toISODate(date).slice(0, 7)
}

// Every month from one date to another, as "YYYY-MM" keys.
export function monthsBetween(fromISO, toISO) {
  const months = []
  let key = fromISO.slice(0, 7)
  const last = toISO.slice(0, 7)
  while (key <= last) {
    months.push(key)
    key = addMonths(key, 1)
  }
  return months
}

export function isInRange(iso, { from, to }) {
  return (!from || iso >= from) && (!to || iso <= to)
}
