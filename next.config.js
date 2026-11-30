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
 * Client rooms (/deliver/<token>, and the demo room at /demo): no other site may frame them, so
 * nobody can lay a page over a room and trick a client into approving. The referrer carries the
 * origin only, never the URL with its token. Not no-referrer: Cloudflare Stream's allowed-origins
 * check reads the referrer's origin.
 */
const CLIENT_ROOM_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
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
      { source: "/deliver/:path*", headers: CLIENT_ROOM_HEADERS },
      { source: "/demo", headers: CLIENT_ROOM_HEADERS },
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

module.exports = nextConfig;
