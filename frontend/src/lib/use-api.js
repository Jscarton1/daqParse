import { useEffect, useState } from "react"
import { apiRequest } from "@/lib/api"

// Loads JSON from a Django address and keeps it up to date.
//
//   const { data, error, loading, reload } = useApi("/costs/jobs/")
//
// Pass null to load nothing (e.g. until a job is chosen). Call reload() after
// changing something so the page shows the new data. While reloading, the
// previous data stays on screen instead of flashing empty.
export function useApi(path) {
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState({ path: null, key: null, data: null, error: null })
  const key = path ? `${path}#${version}` : null

  useEffect(() => {
    if (!path) return
    let ignore = false
    apiRequest(path).then(
      (data) => !ignore && setResult({ path, key, data, error: null }),
      (error) => !ignore && setResult({ path, key, data: null, error })
    )
    return () => {
      ignore = true
    }
  }, [path, key])

  const samePath = path !== null && result.path === path
  return {
    data: samePath ? result.data : null,
    error: result.key === key ? result.error : null,
    loading: path !== null && result.key !== key,
    reload: () => setVersion((current) => current + 1),
  }
}
