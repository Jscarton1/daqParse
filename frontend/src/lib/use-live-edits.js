import { useRef, useState } from "react"

// Edit first, save in the background: a change shows on screen the moment
// it's made, and is sent to Django right after. Each item (e.g. one estimate
// line) has at most one request in flight, so its saves arrive in order;
// changes made meanwhile are combined into the next request.
//
//   const lines = useLiveEdits((id, changes) =>
//     apiRequest(`/costs/estimate-lines/${id}/`, { method: "PATCH", body: changes }))
//   lines.edit(12, { quantity: 40 })     // shows at once, saves soon after
//   lines.pending[12]                    // { quantity: 40 } until Django has answered
//   lines.saved[12]                      // the line as Django last returned it
//   lines.failed                         { id, error } of the last refused change
//
// A change Django refuses is dropped (the cell goes back to the saved value)
// and the reason is kept in `failed`.
export function useLiveEdits(save) {
  const [pending, setPending] = useState({})
  const [saved, setSaved] = useState({})
  const [failed, setFailed] = useState(null)
  const pendingRef = useRef({}) // the same as `pending`, readable from async code
  const busy = useRef(new Set())

  function updatePending(update) {
    pendingRef.current = update(pendingRef.current)
    setPending(pendingRef.current)
  }

  async function flush(id) {
    const changes = pendingRef.current[id]
    if (busy.current.has(id) || !changes) return
    busy.current.add(id)
    try {
      const result = await save(id, changes)
      setSaved((current) => ({ ...current, [id]: result }))
    } catch (problem) {
      setFailed({ id, error: problem })
    }
    // Sent values are no longer pending: saved, or refused and dropped.
    // Anything typed since they were sent stays pending.
    updatePending((current) => {
      const left = { ...current[id] }
      for (const [field, value] of Object.entries(changes)) if (Object.is(left[field], value)) delete left[field]
      const next = { ...current }
      if (Object.keys(left).length) next[id] = left
      else delete next[id]
      return next
    })
    busy.current.delete(id)
    if (pendingRef.current[id]) flush(id)
  }

  function edit(id, changes) {
    setFailed((current) => (current?.id === id ? null : current))
    updatePending((current) => ({ ...current, [id]: { ...current[id], ...changes } }))
    flush(id)
  }

  return { pending, saved, failed, edit }
}
