// Rounds an axis step to 1, 2, 2.5 or 5 times a power of ten.
function niceStep(rough) {
  const power = 10 ** Math.floor(Math.log10(rough))
  const fraction = rough / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return nice * power
}

// Round axis values from 0 up past max, e.g. max 437 -> [0, 100, 200, 300, 400, 500].
export function axisTicks(max, count = 4) {
  if (max <= 0) return [0]
  const step = niceStep(max / count)
  const ticks = []
  for (let tick = 0; tick < max + step; tick += step) ticks.push(tick)
  return ticks
}
