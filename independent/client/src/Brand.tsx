import { useId } from "react";
import "./brand.css";

/* Pump Power brand: emerald futuristic fuel-nozzle logo (client reference,
   2026-12-28) with animated glow (theme.css .pp-logo) + cursive wordmark.
   Clicking the logo/name anywhere it is used as a brand button switches
   to the home screen (Executive Dashboard). */

export function NozzleLogo({ size = 38, className = "" }: { size?: number; className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const badge = `pp-badge-${uid}`;
  const nozzle = `pp-nozzle-${uid}`;
  const glow = `pp-glow-${uid}`;
  const clip = `pp-clip-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Pump Power fuel nozzle logo"
      className={`pp-logo shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={badge} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#173a75" />
          <stop offset="55%" stopColor="#0a1f44" />
          <stop offset="100%" stopColor="#060f27" />
        </linearGradient>
        <linearGradient id={nozzle} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#065f46" />
          <stop offset="45%" stopColor="#059669" />
          <stop offset="80%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#a7f3d0" />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0%" stopColor="#34d399" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
        </radialGradient>
        <clipPath id={clip}>
          <rect x="1.5" y="1.5" width="61" height="61" rx="16" />
        </clipPath>
      </defs>
      <rect x="1.5" y="1.5" width="61" height="61" rx="16" fill={`url(#${badge})`} stroke="rgba(255,255,255,.28)" strokeWidth="1" />
      <g clipPath={`url(#${clip})`}>
        <circle cx="50" cy="10" r="24" fill={`url(#${glow})`} />
        {/* hose sweeping out of the badge */}
        <path d="M21 46 C13.5 48.5 9.5 54.5 11 64" fill="none" stroke="rgba(147,197,253,.9)" strokeWidth="4.6" strokeLinecap="round" />
        <path d="M21 46 C13.5 48.5 9.5 54.5 11 64" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="1.6" strokeLinecap="round" />
        {/* fuel drop falling from the spout tip */}
        <path d="M50.5 19.5c2.1 2.9 3.1 4.6 3.1 6.2a3.1 3.1 0 1 1-6.2 0c0-1.6 1-3.3 3.1-6.2z" fill="#6ee7b7" />
        {/* nozzle silhouette: spout, body and grip */}
        <path
          d="M46.5 5 L53.5 11.5 L43 26 L47 30.5 L38.5 41 L33.5 39.5 L28.5 47.5 L24 52 L17 45 L22 36.5 L18.5 32.5 L27.5 23.5 L35.5 16 Z"
          fill={`url(#${nozzle})`}
          stroke="rgba(255,255,255,.4)"
          strokeWidth="0.9"
          strokeLinejoin="round"
        />
        {/* trigger guard + trigger */}
        <path d="M38 42 C35 49 29 51 25 47" fill="none" stroke="rgba(255,255,255,.92)" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M33 41.5 L29.5 46" fill="none" stroke="rgba(255,255,255,.92)" strokeWidth="2.4" strokeLinecap="round" />
        {/* spout highlight + valve detail */}
        <path d="M36.5 17 L45 8.5" fill="none" stroke="rgba(255,255,255,.8)" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="33.5" cy="29.5" r="2.7" fill="rgba(10,31,68,.55)" />
        <circle cx="32.8" cy="28.8" r="0.9" fill="rgba(255,255,255,.85)" />
      </g>
      <rect x="1.5" y="1.5" width="61" height="61" rx="16" fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="1" />
    </svg>
  );
}

export function PumpPowerWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`pp-wordmark ${className}`}>
      Pump <span className="pp-wordmark-power">Power</span>
    </span>
  );
}

/* Clickable brand: logo + cursive name. onHome switches to the dashboard. */
export function PumpPowerBrand({
  onHome,
  subtitle,
  logoSize = 38,
  wordmarkClassName = "text-[20px] sm:text-[23px]",
  className = "",
}: {
  onHome: () => void;
  subtitle?: string;
  logoSize?: number;
  wordmarkClassName?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onHome}
      aria-label="Pump Power — go to home dashboard"
      title="Pump Power · Home"
      className={`pp-brand flex min-w-0 items-center gap-2 rounded-xl px-1 py-0.5 text-left text-white ${className}`}
    >
      <NozzleLogo size={logoSize} />
      <span className="min-w-0">
        <PumpPowerWordmark className={`block ${wordmarkClassName}`} />
        {subtitle ? (
          <span className="hidden truncate text-[11px] leading-tight text-blue-200 sm:block">{subtitle}</span>
        ) : null}
      </span>
    </button>
  );
}
