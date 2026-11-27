import type { Session } from 'electron'

/**
 * Account / session maintenance for the isolated persist:ytm partition.
 * Everything lives under the current user's `app.getPath('userData')`, so each Windows
 * user (and each person who installs the app) has a completely separate Google session.
 */

/** Signs out of Google/YouTube and wipes every site-data store of the partition. */
export async function signOutAndClear(ses: Session): Promise<void> {
  await ses.clearStorageData({
    storages: [
      'cookies',
      'localstorage',
      'indexdb',
      'serviceworkers',
      'cachestorage',
      'filesystem',
      'shadercache'
    ]
  })
  await ses.clearCache()
  await ses.clearAuthCache()
  await ses.cookies.flushStore()
}

/** Clears cached files only; stays signed in. */
export async function clearCacheOnly(ses: Session): Promise<void> {
  await ses.clearCache()
  await ses.clearCodeCaches({})
}
