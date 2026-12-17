/**
 * Hostname of a URL or bare domain from the environment, or null.
 */
function hostOf(value) {
  if (!value) return null;
  try {
    return new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).hostname;
  } catch {
    return null;
  }
}

// Only our own storage hosts may be fetched by the image optimizer (/_next/image).
// Remote images in the app use `unoptimized` and never reach it.
const configuredImageHosts = [
  hostOf(process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN),
  hostOf(process.env.NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN),
  hostOf(process.env.NEXT_PUBLIC_SUPABASE_URL),
].filter(Boolean);

/**
 * Baseline security headers for every route.
 */
const GLOBAL_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Report-only: nothing is blocked yet. Watch the browser console, then enforce.
  { key: "Content-Security-Policy-Report-Only", value: buildReportOnlyCsp() },
];

/**
 * Clickjacking protection for sensitive routes (client rooms, admin panel, auth & invites).
 * The referrer carries the origin only, never the URL with its token. Not no-referrer:
 * Cloudflare Stream's allowed-origins check reads the referrer's origin.
 */
const CLIENT_ROOM_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const FRAME_DENY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
];

/** Pages other sites may frame: public portfolios (/p) and short links (/r, which sets its own CSP). */
const EMBEDDABLE_PATHS = ["p", "r"];

/** Origins of the services the pages talk to, for the report-only CSP. */
function cspHosts(...values) {
  return values.map(hostOf).filter(Boolean).map((host) => `https://${host}`);
}

function buildReportOnlyCsp() {
  const supabase = hostOf(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const posthog = cspHosts(process.env.NEXT_PUBLIC_POSTHOG_HOST, process.env.NEXT_PUBLIC_POSTHOG_UI_HOST).filter(
    (origin) => origin !== "https://ingest"
  );
  const sentry = cspHosts(process.env.NEXT_PUBLIC_SENTRY_DSN?.replace(/^(https?:\/\/)[^@]*@/, "$1"));
  const r2 = cspHosts(process.env.NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN, process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN);
  const posthogAssets = ["https://eu-assets.i.posthog.com", "https://eu.i.posthog.com"];
  const directives = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'", "'unsafe-inline'", "'unsafe-eval'", "https://js.stripe.com", "https://challenges.cloudflare.com",
      "https://connect.facebook.net", ...posthog, ...posthogAssets,
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": [
      "'self'", "data:", "blob:", "https://www.facebook.com", "https://*.stripe.com", "https://*.cloudflarestream.com",
      "https://videodelivery.net", ...r2, ...(supabase ? [`https://${supabase}`] : []),
    ],
    "media-src": ["'self'", "blob:", "https://*.cloudflarestream.com", "https://videodelivery.net", ...r2],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'", "https://api.stripe.com", "https://challenges.cloudflare.com", "https://www.facebook.com",
      "https://connect.facebook.net", "https://*.cloudflarestream.com", "https://videodelivery.net",
      ...posthog, ...posthogAssets, ...r2, ...sentry, "https://*.ingest.sentry.io", "https://*.ingest.de.sentry.io",
      ...(supabase ? [`https://${supabase}`, `wss://${supabase}`] : []),
    ],
    "frame-src": [
      "'self'", "https://js.stripe.com", "https://hooks.stripe.com", "https://challenges.cloudflare.com",
      "https://*.cloudflarestream.com", "https://iframe.videodelivery.net", "https://www.facebook.com",
    ],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${[...new Set(sources)].join(" ")}`)
    .join("; ");
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['192.168.100.130'],
  reactStrictMode: true,
  // Only the local Silo setup sets it (scripts/silo-local), to run beside the normal dev server.
  ...(process.env.NEXT_DIST_DIR
    ? { distDir: process.env.NEXT_DIST_DIR, agentRules: false, typescript: { tsconfigPath: "scripts/silo-local/tsconfig.json" } }
    : {}),
  async headers() {
    return [
      { source: "/:path*", headers: GLOBAL_SECURITY_HEADERS },
      // Everything but the embeddable paths cannot be framed by other sites.
      { source: `/((?!(?:${EMBEDDABLE_PATHS.join("|")})(?:/|$)).*)`, headers: FRAME_DENY_HEADERS },
      { source: "/deliver/:path*", headers: CLIENT_ROOM_HEADERS },
      { source: "/demo", headers: CLIENT_ROOM_HEADERS },
      { source: "/admin/:path*", headers: FRAME_DENY_HEADERS },
      { source: "/login", headers: FRAME_DENY_HEADERS },
      { source: "/signup", headers: FRAME_DENY_HEADERS },
      { source: "/mfa", headers: FRAME_DENY_HEADERS },
      { source: "/forgot-password", headers: FRAME_DENY_HEADERS },
      { source: "/reset-password", headers: FRAME_DENY_HEADERS },
      { source: "/accept-terms", headers: FRAME_DENY_HEADERS },
      { source: "/welcome/:path*", headers: FRAME_DENY_HEADERS },
      { source: "/invite/:path*", headers: FRAME_DENY_HEADERS },
    ];
  },
  images: {
    remotePatterns: [...new Set(configuredImageHosts)].map((hostname) => ({
      protocol: "https",
      hostname,
    })),
  },
  async rewrites() {
    return [
      // PostHog reverse proxy: lets the browser SDK call /ingest on
      // our own domain so ad-blockers don't strip it.
      {
        source: "/ingest/static/:path*",
        destination: "https://eu-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://eu.i.posthog.com/:path*",
      },
    ];
  },
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withSentryConfig } = require("@sentry/nextjs/config");

module.exports = withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
