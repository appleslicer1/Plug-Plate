import { useId } from "react";

/** App mark: a plate with a charging bolt, flanked by fork and knife (matches the app icon). */
export default function Logo({ size = 28 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#30d158" />
          <stop offset="1" stopColor="#0a84ff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${id}-bg)`} />
      <g fill="#fff">
        <path d="M4.5 8.5h.9v4.2H6V8.5h.9v4.2h.6V8.5h.9v4.6a1.6 1.6 0 0 1-1.2 1.55V23.5a.75.75 0 0 1-1.5 0v-8.85A1.6 1.6 0 0 1 4.5 13.1z" />
        <path d="M27.4 8.5v15a.75.75 0 0 1-1.5 0v-6.2h-1.1c0-4.6.8-7.6 2.6-8.8z" />
        <circle cx="16" cy="16" r="7.4" />
      </g>
      <circle cx="16" cy="16" r="5.5" fill="none" stroke="#0a84ff" strokeOpacity=".25" strokeWidth="1" />
      <path d="M17 11.3 13.2 16.7h2.6l-.8 4 3.8-5.4h-2.6z" fill="#0a84ff" />
    </svg>
  );
}
