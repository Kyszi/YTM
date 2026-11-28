/**
 * Preload for the Google sign-in window ONLY (main frame). The window presents either a Chrome or a Firefox identity
 * (see main/session/user-agent.ts); this makes what page scripts can read (navigator.userAgentData, window.chrome ...)
 * agree with the User-Agent and client-hint headers the network layer sends. The User-Agent string is the single source
 * of truth, so switching identity needs no extra plumbing. No debugger / CDP is involved.
 *
 * Sandboxed preloads can only require 'electron', so everything is bundled into this one file.
 */
import { webFrame } from 'electron'
import { firefoxIdentityPatch } from './inject/ff-patch'
import { uaDataPatch } from './inject/ua-patch'

if (/Firefox\//.test(navigator.userAgent)) {
  void webFrame.executeJavaScript(`(${firefoxIdentityPatch.toString()})();`)
} else {
  void webFrame.executeJavaScript(`(${uaDataPatch.toString()})(${JSON.stringify(process.versions.chrome)});`)
}
