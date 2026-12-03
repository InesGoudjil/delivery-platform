"use client";

import React, { useMemo } from "react";
import { generateAccentVariables } from "@/lib/theme-utils";

interface AmbientBackgroundProps {
  children?: React.ReactNode;
  className?: string;
  variant?: "full" | "hero" | "subtle";
  animated?: boolean;
  showNoise?: boolean;
  accentColor?: string;
}

/**
 * Production-ready ambient cinematic glow background.
 *
 * Dynamically retints to the workspace or portfolio accent color via CSS variables
 * (--acc-rgb, --acc2-rgb) with high-gamut color blending and hardware-accelerated drift.
 */
export function AmbientBackground({
  children,
  className = "",
  variant = "full",
  animated = true,
  showNoise = true,
  accentColor,
}: AmbientBackgroundProps) {
  const isHero = variant === "hero";
  const isSubtle = variant === "subtle";

  const inlineStyles: React.CSSProperties = useMemo(() => {
    if (!accentColor) return {};
    return generateAccentVariables(accentColor) as React.CSSProperties;
  }, [accentColor]);

  // Each glow is a soft gradient that fades to nothing on its own, on a box that reaches twice the
  // old blur radius past the shape. It used to be a hard-edged shape under filter: blur(90-120px),
  // a large blur the browser redrew as the layers drifted (heavy on laptops and phones). Now the
  // drift only moves layers that are already painted. The stops were fitted to the old look:
  // measured side by side, the two differ by about one brightness step per colour channel.
  const renderGlowElements = () => (
    <>
      {/* Left Glowing Fluid Ribbon */}
      <div
        className={`absolute transition-opacity duration-700 ease-out ${
          animated ? "animate-aura-drift-left" : ""
        } ${
          isHero
            ? "-top-24 -left-40 h-[700px] w-[500px] opacity-85"
            : isSubtle
            ? "-top-32 -left-48 h-[750px] w-[520px] opacity-45"
            : "-top-24 -left-44 h-[900px] w-[600px] opacity-80"
        }`}
        style={{
          transform: "rotate(-18deg) translate3d(0, 0, 0)",
          willChange: animated ? "transform" : "auto",
        }}
      >
        <div
          className="absolute"
          style={{
            // The subtle variant's wider blur spread its colour thinner: 75% matched it best.
            opacity: isSubtle ? 0.75 : 1,
            inset: `-${2 * (isSubtle ? 120 : isHero ? 90 : 95)}px`,
            background:
              "radial-gradient(closest-side at 45% 45%, rgba(var(--acc-rgb, 245, 85, 29), 0.75) 0%, rgba(223, 24, 116, 0.55) 45%, rgba(136, 23, 159, 0.35) 68%, rgba(136, 23, 159, 0.175) 84%, rgba(136, 23, 159, 0.053) 94%, transparent 100%)",
          }}
        />
      </div>

      {/* Right Glowing Fluid Ribbon */}
      <div
        className={`absolute transition-opacity duration-700 ease-out ${
          animated ? "animate-aura-drift-right" : ""
        } ${
          isHero
            ? "top-12 -right-32 h-[750px] w-[520px] opacity-80"
            : isSubtle
            ? "top-1/4 -right-44 h-[800px] w-[540px] opacity-40"
            : "top-16 -right-40 h-[950px] w-[620px] opacity-75"
        }`}
        style={{
          transform: "rotate(24deg) translate3d(0, 0, 0)",
          willChange: animated ? "transform" : "auto",
        }}
      >
        <div
          className="absolute"
          style={{
            // The subtle variant's wider blur spread its colour thinner: 75% matched it best.
            opacity: isSubtle ? 0.75 : 1,
            inset: `-${2 * (isSubtle ? 120 : isHero ? 90 : 100)}px`,
            background:
              "radial-gradient(closest-side at 55% 45%, rgba(136, 23, 159, 0.65) 0%, rgba(var(--acc-rgb, 245, 85, 29), 0.55) 45%, rgba(var(--acc2-rgb, 255, 138, 69), 0.3) 68%, rgba(var(--acc2-rgb, 255, 138, 69), 0.15) 84%, rgba(var(--acc2-rgb, 255, 138, 69), 0.045) 94%, transparent 100%)",
          }}
        />
      </div>

      {/* Center-Bottom Subtle Warm Core */}
      <div
        className={`absolute -bottom-28 left-1/2 transition-opacity duration-700 ease-out ${
          isSubtle
            ? "h-[350px] w-[600px] opacity-30"
            : "h-[450px] w-[800px] opacity-50"
        }`}
        style={{ transform: "translate3d(-50%, 0, 0)" }}
      >
        <div
          className="absolute"
          style={{
            inset: "-220px",
            background:
              "radial-gradient(closest-side, rgba(var(--acc-rgb, 245, 85, 29), 0.225) 0%, rgba(223, 24, 116, 0.113) 40%, rgba(223, 24, 116, 0.036) 70%, transparent 100%)",
          }}
        />
      </div>

      {/* High-Fidelity SVG Film Grain / Noise Overlay to eliminate gradient banding */}
      {showNoise && (
        <div
          className="absolute inset-0 opacity-[0.04] mix-blend-overlay pointer-events-none"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.75' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")`,
          }}
        />
      )}
    </>
  );

  if (!children) {
    return (
      <div
        className={`pointer-events-none fixed inset-0 z-0 overflow-hidden select-none ${className}`}
        aria-hidden="true"
        style={inlineStyles}
      >
        {renderGlowElements()}
      </div>
    );
  }

  return (
    <div className={`relative w-full overflow-hidden ${className}`} style={inlineStyles}>
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
        aria-hidden="true"
      >
        {renderGlowElements()}
      </div>
      <div className="relative z-10">{children}</div>
    </div>
  );
}

export default AmbientBackground;
