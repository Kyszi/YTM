import { useCallback, useEffect, useState } from 'react'
import type { PlayerState, PluginInfo } from '../../shared/types'

export function usePlayerState(): PlayerState | null {
  const [state, setState] = useState<PlayerState | null>(null)
  useEffect(() => {
    let alive = true
    void window.ytmd.player.getState().then((s) => alive && setState(s))
    const off = window.ytmd.player.onState((s) => setState(s))
    return () => {
      alive = false
      off()
    }
  }, [])
  return state
}

export function usePlugins(): { plugins: PluginInfo[]; refresh: () => void } {
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const refresh = useCallback(() => {
    void window.ytmd.plugins.list().then(setPlugins)
  }, [])
  useEffect(() => {
    refresh()
    return window.ytmd.plugins.onChanged(setPlugins)
  }, [refresh])
  return { plugins, refresh }
}
