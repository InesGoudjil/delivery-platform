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
