import { parseISODate } from "@/lib/dates"

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
})

const compactCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
})

const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 0 })

// $1,250,000 - or $1.3M with { compact: true }
export function formatCurrency(value, { compact = false } = {}) {
  return (compact ? compactCurrency : currency).format(value || 0)
}

// 0.5 -> "50%". Nothing to show (e.g. no bids decided yet) -> "–".
export function formatPercent(value) {
  return value == null ? "–" : percent.format(value)
}

export function formatNumber(value, maximumFractionDigits = 0) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits }).format(value || 0)
}

// "2026-03-02" -> "Mar 2, 2026"
export function formatDate(iso) {
  if (!iso) return "–"
  return parseISODate(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

// 1 -> "1 pile", 1200 -> "1,200 piles"
export function plural(count, word) {
  return `${count.toLocaleString()} ${count === 1 ? word : `${word}s`}`
}

const twoDigits = (number) => String(number).padStart(2, "0")

// A length of time in seconds: 556 -> "9m 16s", 3817 -> "1h 03m", 42 -> "42s".
// Nothing to show -> "–".
export function formatDuration(seconds) {
  if (seconds == null) return "–"
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours) return `${hours}h ${twoDigits(minutes)}m`
  if (minutes) return `${minutes}m ${twoDigits(total % 60)}s`
  return `${total}s`
}

// A clock time given as seconds after midnight: 25740 -> "07:09".
// Past midnight (a day that ran late) -> "00:30 (+1 day)".
export function formatClock(secondsAfterMidnight) {
  if (secondsAfterMidnight == null) return "–"
  const total = Math.round(secondsAfterMidnight / 60) // minutes
  const days = Math.floor(total / 1440)
  const time = `${twoDigits(Math.floor((total % 1440) / 60))}:${twoDigits(total % 60)}`
  return days > 0 ? `${time} (+${days} day)` : time
}

// "2026-07-06T15:14:55" -> "15:14" (the clock time, as the rig recorded it)
export function formatTimeOfDay(iso) {
  return iso ? iso.slice(11, 16) : "–"
}

// "2026-03" -> "Mar" (or "March 2026" with { long: true })
export function formatMonth(monthKey, { long = false } = {}) {
  return parseISODate(`${monthKey}-01`).toLocaleDateString(
    "en-US",
    long ? { month: "long", year: "numeric" } : { month: "short" }
  )
}
