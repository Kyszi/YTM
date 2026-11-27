import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement>
const base = (p: P): P => ({ width: 16, height: 16, viewBox: '0 0 24 24', fill: 'currentColor', ...p })

export const PlayIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 5v14l11-7z" />
  </svg>
)
export const PauseIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
  </svg>
)
export const NextIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M6 6l9 6-9 6zM16 6h2v12h-2z" />
  </svg>
)
export const PrevIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M18 6l-9 6 9 6zM6 6h2v12H6z" />
  </svg>
)
export const VolumeIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 9v6h4l5 4V5L8 9zM16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M4 9v6h4l5 4V5L8 9z" />
  </svg>
)
export const MuteIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 9v6h4l5 4V5L8 9z" />
    <path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
)
export const HeartIcon = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p)} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" />
  </svg>
)
export const GearIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />
  </svg>
)
export const MiniIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor" />
  </svg>
)
export const PinIcon = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p)} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
    <path d="M9 3h6l-1 6 4 3v2H6v-2l4-3zM12 14v7" />
  </svg>
)
export const LyricsIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M4 7h16M4 12h10M4 17h13" />
  </svg>
)
export const CommandIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.2-4.2" />
  </svg>
)
export const MinimizeIcon = (p: P) => (
  <svg {...base({ width: 12, height: 12, ...p })} fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M5 12h14" />
  </svg>
)
export const MaximizeIcon = (p: P) => (
  <svg {...base({ width: 12, height: 12, ...p })} fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="5" y="5" width="14" height="14" />
  </svg>
)
export const RestoreIcon = (p: P) => (
  <svg {...base({ width: 12, height: 12, ...p })} fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="4" y="8" width="12" height="12" />
    <path d="M8 8V4h12v12h-4" />
  </svg>
)
export const CloseIcon = (p: P) => (
  <svg {...base({ width: 12, height: 12, ...p })} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)
export const BackIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M15 5l-7 7 7 7" />
  </svg>
)
export const ForwardIcon = (p: P) => (
  <svg {...base(p)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 5l7 7-7 7" />
  </svg>
)
