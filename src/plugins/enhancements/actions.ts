/** What the injected player-bar buttons may ask main to do. A fixed whitelist: the page is untrusted. */
export const PAGE_ACTIONS = ['mini-player', 'visualizer', 'devices', 'palette', 'sleep', 'eq', 'sink-fallback', 'continue-remote', 'recap'] as const
export type PageAction = (typeof PAGE_ACTIONS)[number]

export function parsePageAction(value: unknown): PageAction | null {
  if (typeof value !== 'string' || value.length > 32) return null
  return (PAGE_ACTIONS as readonly string[]).includes(value) ? (value as PageAction) : null
}

/** Visualizer toggle for the page: flips the on-screen bars regardless of the Visualizer plugin's own state. */
export const TOGGLE_VISUALIZER_JS =
  'window.__ytmdAudio && window.__ytmdAudio.setViz({ enabled: !window.__ytmdAudio.status().viz, stream: false });'
