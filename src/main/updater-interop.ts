/**
 * electron-updater is CommonJS with lazy getters: depending on how the bundler interops a dynamic
 * import, the updater instance is on the namespace or on `default`. Accept both (regression: the
 * packaged app once threw "Cannot read properties of undefined (reading 'checkForUpdates')").
 */
export function resolveAutoUpdater<T>(mod: { autoUpdater?: T; default?: { autoUpdater?: T } }): T {
  const updater = mod.autoUpdater ?? mod.default?.autoUpdater
  if (!updater) throw new Error('electron-updater is not available in this build')
  return updater
}
