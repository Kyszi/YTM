/** Styles for the player-bar enhancements; scoped to the elements the bridge creates. */
export const ENHANCEMENTS_CSS = /* css */ `
/* ---- the whole bar is one solid surface: it takes every pointer event itself (nothing falls through to the page behind
   it) and never chains scrolling to it. The page script (enhancements/inject.ts) additionally swallows clicks, wheel
   turns and drags that land on blank space. This is the one rule here that targets YouTube's own element. */
ytmusic-player-bar { pointer-events: auto !important; overscroll-behavior: contain; }

/* ---- quick-button cluster: one row, one icon size (20px glyph in a 36px target), one gap */
.ytmd-bar-actions { display: inline-flex; align-items: center; flex: none; gap: 2px; height: 40px; margin-right: 6px; }
.ytmd-bar-btn {
  all: unset; box-sizing: border-box; cursor: pointer; flex: none; width: 36px; height: 36px; display: inline-grid; place-items: center;
  border-radius: 50%; color: var(--yt-spec-text-secondary, #aaa); transition: background .15s ease, color .15s ease, transform .15s ease;
}
.ytmd-bar-btn svg { display: block; width: 20px; height: 20px; fill: currentColor; }
.ytmd-bar-btn:hover { background: rgba(255,255,255,.12); color: #fff; transform: translateY(-1px); }
.ytmd-bar-btn:active { transform: translateY(0) scale(.96); }
.ytmd-bar-btn:focus-visible { outline: 2px solid var(--ytm-accent, #fff); outline-offset: 1px; }

/* ---- audio quality badge: same height as a text line, never wraps, drops out before it can collide with the timestamp */
.ytmd-quality {
  display: inline-flex; align-items: center; align-self: center; flex: none; box-sizing: border-box; height: 22px; margin-left: 12px; padding: 0 9px;
  border-radius: 999px; font: 500 11px/1 Roboto, 'Segoe UI', sans-serif; letter-spacing: .02em; font-variant-numeric: tabular-nums;
  color: var(--yt-spec-text-secondary, #bbb); background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.16);
  white-space: nowrap; max-width: 168px; overflow: hidden; text-overflow: ellipsis; user-select: none;
}

/* ---- "Playing on this PC" chip: part of the cluster, so it can never cover the sidebar */
#ytmd-status {
  display: inline-flex; align-items: center; flex: none; box-sizing: border-box; gap: 6px; height: 24px; margin-right: 6px; padding: 0 10px;
  border-radius: 999px; font: 500 11px/1 Roboto, 'Segoe UI', sans-serif; letter-spacing: .02em; white-space: nowrap; user-select: none;
  color: var(--yt-spec-text-secondary, #bbb); background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12);
  transition: color .2s ease, border-color .2s ease;
}
#ytmd-status .ytmd-status-dot { width: 7px; height: 7px; border-radius: 50%; background: #6b6b75; transition: background .2s ease, box-shadow .2s ease; }
#ytmd-status.playing { color: #fff; border-color: rgba(255,255,255,.2); }
#ytmd-status.elsewhere { cursor: pointer; max-width: 340px; color: #fff; border-color: rgba(245,185,66,.45); }
#ytmd-status.elsewhere:hover { background: rgba(245,185,66,.12); }
#ytmd-status.elsewhere .ytmd-status-dot { background: #f5b942; box-shadow: 0 0 8px rgba(245,185,66,.55); }
#ytmd-status .ytmd-status-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
#ytmd-status.playing .ytmd-status-dot { background: var(--ytm-accent, #3ddc84); box-shadow: 0 0 8px var(--ytm-glow, rgba(61,220,132,.6)); }

/* ---- narrow windows: shed the least important pieces first */
@media (max-width: 1240px) { .ytmd-bar-btn[data-ytmd-low] { display: none !important; } }
@media (max-width: 1100px) { .ytmd-quality { display: none !important; } #ytmd-status .ytmd-status-text { display: none; } #ytmd-status { padding: 0 8px; } }
@media (max-width: 900px) { #ytmd-status { display: none !important; } }
`
