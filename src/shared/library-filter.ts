/**
 * "Default Library to Playlists": the decision logic, kept pure so it is unit-tested and so it can be handed to the
 * page as source text (the in-page bridge receives `libraryFilterStep.toString()`; keep this function SELF-CONTAINED:
 * no imports, no references to other module-level code).
 *
 * The rule is per VISIT. A visit starts when the user comes to the Library from somewhere else and lasts until they
 * leave it. The Playlists filter is applied at most once per visit, and only if the user has not already chosen
 * something themselves (a chip, "All", a deep link to Songs ...). After that the page is left alone, so switching
 * back to All / Songs / Albums / Artists / Podcasts is never undone.
 */

/** Where in the Library a page path is. `landing` is the unfiltered "All" view; `filtered` is any chip page. */
export type LibraryPathKind = 'landing' | 'filtered' | 'other'

export interface LibraryVisit {
  /** The user is somewhere inside the Library right now. */
  inLibrary: boolean
  /** Nothing more may be auto-applied during this visit (already applied, or the user chose a view themselves). */
  handled: boolean
}

export type LibraryEvent =
  /** A page navigation finished (`path` = location.pathname). */
  | { type: 'navigate'; path: string }
  /** The user picked a view (a real click on a filter chip or on "All"). */
  | { type: 'user-choice' }
  /**
   * The user clicked the sidebar Library button while on `path`. From a chip page that is a deliberate "open the
   * Library" (a fresh visit); on the unfiltered view it changes nothing, so asking for "All" is never undone.
   */
  | { type: 'reopen'; path: string }

export interface LibraryStep {
  state: LibraryVisit
  /** Apply the Playlists filter now. */
  apply: boolean
}

export const INITIAL_LIBRARY_VISIT: LibraryVisit = { inLibrary: false, handled: false }

export function libraryFilterStep(state: LibraryVisit, event: LibraryEvent, enabled: boolean): LibraryStep {
  if (event.type === 'user-choice') return { state: { inLibrary: state.inLibrary, handled: true }, apply: false }
  const path = String(event.path || '').replace(/\/+$/, '').toLowerCase()
  const kind: LibraryPathKind = path === '/library' ? 'landing' : path.indexOf('/library/') === 0 ? 'filtered' : 'other'
  if (event.type === 'reopen') return kind === 'filtered' ? { state: { inLibrary: false, handled: false }, apply: false } : { state, apply: false }
  if (kind === 'other') return { state: { inLibrary: false, handled: false }, apply: false }

  // First library page after being elsewhere: a new visit.
  const handled = state.inLibrary ? state.handled : false
  if (kind === 'filtered') return { state: { inLibrary: true, handled: true }, apply: false } // already on a chip page
  if (enabled && !handled) return { state: { inLibrary: true, handled: true }, apply: true }
  return { state: { inLibrary: true, handled }, apply: false }
}
