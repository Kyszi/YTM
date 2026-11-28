/** Discord application ids are numeric snowflakes. */
export const CLIENT_ID = /^\d{17,20}$/

export const DEVELOPER_PORTAL_URL = 'https://discord.com/developers/applications'

export type AppIdParse = { ok: true; id: string } | { ok: false; reason: string }

/**
 * Pulls an Application ID out of whatever is on the clipboard: the bare number (what the portal's "Copy" button
 * gives), a number with stray spaces / quotes, or the portal address of the application
 * (https://discord.com/developers/applications/123.../information).
 */
export function parseApplicationId(clipboard: unknown): AppIdParse {
  if (typeof clipboard !== 'string' || clipboard.trim() === '') return { ok: false, reason: 'The clipboard is empty. Copy the Application ID from the Discord Developer Portal first.' }
  if (clipboard.length > 2000) return { ok: false, reason: 'The clipboard holds a lot of text, not an Application ID.' }
  const text = clipboard.trim().replace(/^["'`]+|["'`]+$/g, '').trim()
  if (CLIENT_ID.test(text)) return { ok: true, id: text }
  const fromUrl = /^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/developers\/applications\/(\d{17,20})(?:[/?#]|$)/i.exec(text)
  if (fromUrl) return { ok: true, id: fromUrl[1] }
  if (/^\d+$/.test(text)) return { ok: false, reason: `That number has ${text.length} digits; an Application ID has 17 to 20.` }
  return { ok: false, reason: 'The clipboard does not hold an Application ID (17 to 20 digits). In the Developer Portal open your application and press Copy under "Application ID".' }
}
