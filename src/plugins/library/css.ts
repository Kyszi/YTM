/**
 * Styles for the Library revamp. Everything is gated on `html[data-ytmd-lib-ui]`, which the page bridge sets only while
 * the revamp is switched on, so turning the setting off (or the plugin) leaves YouTube Music exactly as it was.
 */
export const LIBRARY_CSS = /* css */ `
/* ---- sidebar Library button: clear active state + playlist count badge */
html[data-ytmd-lib-ui] ytmusic-guide-entry-renderer[data-ytmd-lib]:not([is-collapsed]) { border-radius: 12px; transition: background-color .15s ease, box-shadow .15s ease; }
html[data-ytmd-lib-ui] ytmusic-guide-entry-renderer[data-ytmd-lib]:not([is-collapsed])[active] {
  background: color-mix(in srgb, var(--ytm-accent, #ffffff) 16%, transparent) !important;
  box-shadow: inset 3px 0 0 var(--ytm-accent, #ffffff);
}
html[data-ytmd-lib-ui] ytmusic-guide-entry-renderer[data-ytmd-lib][active] .title { font-weight: 600; }
html[data-ytmd-lib-ui] ytmusic-guide-entry-renderer[data-ytmd-lib] .title-group { display: flex; align-items: center; }
.ytmd-lib-count {
  display: inline-flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; min-width: 20px; height: 18px; margin-left: 8px; padding: 0 7px;
  border-radius: 999px; font: 600 11px/1 Roboto, 'Segoe UI', sans-serif; font-variant-numeric: tabular-nums; letter-spacing: .01em;
  color: var(--yt-spec-text-secondary, #cfcfcf); background: rgba(255,255,255,.12); user-select: none;
}
ytmusic-guide-entry-renderer[active] .ytmd-lib-count { color: #0b0b0f; background: var(--ytm-accent, #ffffff); }
ytmusic-guide-entry-renderer[is-collapsed] .ytmd-lib-count { display: none; }

/* ---- Library header: title + playlist count, a segmented filter bar with an explicit "All", and the Recap button.
   The native chip row stays in the page (the bar clicks it), it is only hidden while the bar is showing. */
html[data-ytmd-lib-ui] [data-ytmd-seg] > ytmusic-chip-cloud-renderer { display: none !important; }
#ytmd-lib-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; box-sizing: border-box; width: 100%; padding: 6px 0 16px; }
.ytmd-lib-head { display: flex; flex-direction: column; gap: 3px; flex: none; min-width: 0; }
.ytmd-lib-title { font: 700 26px/1.1 Roboto, 'Segoe UI', sans-serif; color: var(--yt-spec-text-primary, #fff); letter-spacing: -.01em; }
.ytmd-lib-sub { min-height: 14px; font: 500 12px/14px Roboto, 'Segoe UI', sans-serif; color: var(--yt-spec-text-secondary, #aaa); font-variant-numeric: tabular-nums; }
.ytmd-lib-seg {
  display: inline-flex; align-items: center; flex: 0 1 auto; min-width: 0; max-width: 100%; gap: 2px; padding: 3px; box-sizing: border-box; overflow-x: auto; scrollbar-width: none;
  border-radius: 999px; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.1);
}
.ytmd-lib-seg::-webkit-scrollbar { display: none; }
.ytmd-seg {
  all: unset; box-sizing: border-box; cursor: pointer; flex: none; padding: 7px 16px; border-radius: 999px; white-space: nowrap;
  font: 500 13px/1 Roboto, 'Segoe UI', sans-serif; color: var(--yt-spec-text-secondary, #bbb); transition: background .15s ease, color .15s ease;
}
.ytmd-seg:hover { color: #fff; background: rgba(255,255,255,.1); }
.ytmd-seg.on { color: #0b0b0f; background: #fff; font-weight: 600; cursor: default; }
.ytmd-seg:focus-visible, .ytmd-lib-recap:focus-visible { outline: 2px solid var(--ytm-accent, #fff); outline-offset: 2px; }
.ytmd-lib-recap {
  all: unset; box-sizing: border-box; cursor: pointer; flex: none; margin-left: auto; padding: 7px 16px; border-radius: 999px;
  font: 600 13px/1 Roboto, 'Segoe UI', sans-serif; color: #fff; border: 1px solid color-mix(in srgb, var(--ytm-accent, #ffffff) 70%, transparent);
  background: color-mix(in srgb, var(--ytm-accent, #ffffff) 14%, transparent); transition: background .15s ease;
}
.ytmd-lib-recap:hover { background: color-mix(in srgb, var(--ytm-accent, #ffffff) 28%, transparent); }
`
