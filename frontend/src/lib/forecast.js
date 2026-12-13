// Commodity curve forecasting: when will the target number of piles be done?
//
// Dates are handled as "day numbers" (days since 1 Jan 1970, in UTC) so that
// adding days is plain arithmetic and daylight saving never shifts a date.

const DAY_MS = 24 * 60 * 60 * 1000

// "2026-07-06" -> 20640 (its day number)
export function toDay(iso) {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS
}

// 20640 -> "2026-07-06"
export function fromDay(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export const WORK_WEEKS = [
  { value: 5, label: "Monday to Friday" },
  { value: 6, label: "Monday to Saturday" },
  { value: 7, label: "Every day" },
]

// Does the crew work on this day? workDaysPerWeek: 5 = Mon-Fri, 6 = Mon-Sat, 7 = every day.
export function isWorkDay(day, workDaysPerWeek) {
  const weekday = new Date(day * DAY_MS).getUTCDay() // 0 = Sunday, 6 = Saturday
  if (workDaysPerWeek >= 7) return true
  if (weekday === 0) return false
  return workDaysPerWeek >= 6 || weekday !== 6
}

// The finish date if `remaining` piles go in at `perDay` piles per work day,
// starting the work day after `lastDay` (the last day with piles).
// Returns { day, workDays } or null when there's no rate (or it would take
// longer than ten years, which isn't a useful forecast).
//
// Example: 330 piles to go at 7.5 a day -> 44 work days -> the 44th
// Monday-to-Friday day after the last day with piles.
export function forecastFinish(lastDay, remaining, perDay, workDaysPerWeek) {
  if (!(perDay > 0)) return null
  if (remaining <= 0) return { day: lastDay, workDays: 0 }
  const workDays = Math.ceil(remaining / perDay)
  if (workDays > 3650) return null

  let day = lastDay
  let counted = 0
  while (counted < workDays) {
    day += 1
    if (isWorkDay(day, workDaysPerWeek)) counted += 1
  }
  return { day, workDays }
}
