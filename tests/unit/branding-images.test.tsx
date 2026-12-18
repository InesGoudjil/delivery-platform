import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => "/demo-studio",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ workspaceSlug: "demo-studio" }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));

// Base UI shows an avatar image only once the browser has loaded it: render it as a plain <img>.
vi.mock("@/components/ui/avatar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/avatar")>();
  // eslint-disable-next-line @next/next/no-img-element
  return { ...actual, AvatarImage: ({ src, alt }: { src?: string; alt?: string }) => <img src={src} alt={alt} /> };
});

vi.mock("@/lib/client-room/content", () => ({
  ROOM_PAGE_SIZE: 60,
  loadRoomAssets: vi.fn(async () => ({ assets: [], totalAssetsCount: 0, clientName: null, hasMore: false, totals: null })),
  signRoomCover: vi.fn(async () => null),
}));
vi.mock("@/app/actions/deliveries/link-activity", () => ({ recordRoomOpen: vi.fn(async () => undefined) }));

import * as serverModule from "@/core/server";
import PublicPortfolioPage from "@/app/(public)/p/[handle]/page";
import { ClientRoomPage } from "@/app/(public)/deliver/[shareToken]/client-room-page";
import { WorkspaceHeader } from "@/components/workspaces/workspace-header";
import { SidebarProvider } from "@/components/ui/sidebar";
import { BrandingClient } from "@/app/(workspace)/[workspaceSlug]/settings/branding-client";
import type { ClientRoom } from "@/core/security/client-room";

/**
 * Logos and profile photos are stored as R2 objects (a public URL or a key), and rows from before
 * the move may still hold data URLs. Every place that shows them gets a URL the browser can load,
 * and a page built from R2 values carries no image data.
 */

const WS = "10000000-0000-4000-8000-0000000000d1";
const OWNER = "70000000-0000-4000-8000-0000000000d1";
const PORTFOLIO = "20000000-0000-4000-8000-0000000000d1";
const DEL = "30000000-0000-4000-8000-0000000000d1";
const CDN = "https://media.cinespace.example";
const LOGO_KEY = `public/workspaces/${WS}/branding/logo/60000000-0000-4000-8000-0000000000d1/1700000000000-brand-logo.jpg`;
const PHOTO_KEY = `public/workspaces/${WS}/branding/avatars/${OWNER}/1700000000000-profile-avatar.jpg`;
/** An image as the old rows hold it (the demo studio's photo is a 258 KB JPEG). */
const OLD_PHOTO = `data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ${"A".repeat(60_000)}`;
const OLD_LOGO = `data:image/jpeg;base64,/9j/4AAQSkZJRgABAg${"B".repeat(20_000)}`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Every string handed to the page's components: what Next serializes for the browser. */
function propStrings(node: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (typeof node === "string") {
    out.push(node);
  } else if (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const value = node as Record<string, unknown>;
    const entries = "$$typeof" in value ? Object.entries((value.props as object) ?? {}) : Object.entries(value);
    for (const [, child] of entries) propStrings(child, out, seen);
  }
  return out;
}

describe("the public portfolio", () => {
  async function renderPortfolio({ logoUrl, avatarUrl }: { logoUrl: string | null; avatarUrl: string | null }) {
    const services = {
      workspace: {
        getWorkspaceBySlug: vi.fn(async () => ({
          id: WS,
          slug: "demo-studio",
          brandName: "Demo Studio",
          ownerId: OWNER,
          logoUrl,
          accentColor: "#f5551d",
          suspendedAt: null,
        })),
        getWorkspaceById: vi.fn(async () => null),
      },
      portfolio: {
        getPortfolioByWorkspace: vi.fn(async () => ({
          id: PORTFOLIO,
          workspaceId: WS,
          slug: "demo-studio",
          title: "Demo Studio Portfolio",
          bio: "Brand films.",
          isPublished: true,
          appearance: {},
          experience: [],
          stats: {},
        })),
        getPublicPortfolio: vi.fn(async () => null),
      },
      profile: { getProfile: vi.fn(async () => ({ id: OWNER, fullName: "Demo Owner", avatarUrl })) },
      project: { listPortfolioProjects: vi.fn(async () => []), withProjectAssets: vi.fn(async () => []) },
      asset: { listPortfolioAssets: vi.fn(async () => []), getActiveVersions: vi.fn(async () => new Map()) },
      subscription: { getFeatures: vi.fn(async () => ({})) },
      storage: {},
    };
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(services as any);
    const page = await PublicPortfolioPage({ params: Promise.resolve({ handle: "demo-studio" }) });
    return { html: renderToStaticMarkup(page), strings: propStrings(page) };
  }

  it("shows the studio's photo and logo from R2, with no image data in the page", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", CDN);
    // New uploads store the public URL; a bare key resolves to the same place.
    const { html, strings } = await renderPortfolio({ logoUrl: LOGO_KEY, avatarUrl: `${CDN}/${PHOTO_KEY}` });

    expect(html).toContain(`src="${CDN}/${LOGO_KEY}"`);
    expect(html).toContain(`src="${CDN}/${PHOTO_KEY}"`);
    expect(html).not.toMatch(/data:image|;base64,/);
    // What the page hands its client components (the RSC payload) holds the URLs, not image data.
    expect(strings).toContain(`${CDN}/${PHOTO_KEY}`);
    expect(strings.filter((value) => value.startsWith("data:"))).toEqual([]);
  });

  it("loads them through the app's media route when there is no public domain", async () => {
    const { html } = await renderPortfolio({ logoUrl: LOGO_KEY, avatarUrl: PHOTO_KEY });
    expect(html).toContain(`src="/api/media/${LOGO_KEY}"`);
    expect(html).toContain(`src="/api/media/${PHOTO_KEY}"`);
    expect(html).not.toContain("data:image");
  });

  it("still shows a photo and logo stored as data URLs before they were moved", async () => {
    const before = await renderPortfolio({ logoUrl: OLD_LOGO, avatarUrl: OLD_PHOTO });
    expect(before.html).toContain(`src="${OLD_LOGO}"`);
    expect(before.html).toContain(`src="${OLD_PHOTO}"`);
    expect(before.strings).toContain(OLD_PHOTO);

    // The HTML alone carries the photo twice (the About section's two layouts) and the logo once.
    const after = await renderPortfolio({ logoUrl: LOGO_KEY, avatarUrl: PHOTO_KEY });
    expect(before.html.length - after.html.length).toBeGreaterThan(2 * OLD_PHOTO.length + OLD_LOGO.length - 1000);
    expect(after.html).not.toContain("data:image");
  });
});

describe("the client room", () => {
  function room(open: boolean, logoUrl: string | null): ClientRoom {
    return {
      delivery: {
        id: DEL,
        workspaceId: WS,
        title: "Aisha & Omar",
        shareToken: "share_token_demo_room_01",
        status: "in_review",
        expiresAt: "2026-11-01T00:00:00Z",
        appearance: {},
      },
      services: {
        workspace: {
          getWorkspaceById: vi.fn(async () => ({ id: WS, slug: "demo-studio", brandName: "Demo Studio", logoUrl, accentColor: "#f5551d" })),
        },
        subscription: { getFeatures: vi.fn(async () => ({})) },
        portfolio: { getPortfolioByWorkspace: vi.fn(async () => null) },
        profile: { getProfile: vi.fn(async () => null) },
      },
      canView: open,
      canDownload: false,
      canComment: true,
      canApprove: false,
      isDemo: false,
      member: null,
      state: open ? "open" : "expired",
    } as unknown as ClientRoom;
  }

  it("shows the studio's logo from R2 in the room header and on the expired screen", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", CDN);
    const openHtml = renderToStaticMarkup(await ClientRoomPage({ room: room(true, LOGO_KEY) }));
    expect(openHtml).toContain(`src="${CDN}/${LOGO_KEY}"`);

    const expiredHtml = renderToStaticMarkup(await ClientRoomPage({ room: room(false, `${CDN}/${LOGO_KEY}`) }));
    expect(expiredHtml).toContain("Demo Studio");
    expect(expiredHtml).toContain(`src="${CDN}/${LOGO_KEY}"`);
  });

  it("loads a bare key through the app's media route, and still shows an old data-URL logo", async () => {
    expect(renderToStaticMarkup(await ClientRoomPage({ room: room(false, LOGO_KEY) }))).toContain(`src="/api/media/${LOGO_KEY}"`);
    expect(renderToStaticMarkup(await ClientRoomPage({ room: room(true, OLD_LOGO) }))).toContain(`src="${OLD_LOGO}"`);
  });
});

describe("the workspace header", () => {
  const header = (profileAvatar: string | null, logoUrl: string | null = null) =>
    renderToStaticMarkup(
      <SidebarProvider>
        <WorkspaceHeader
          workspace={{ id: WS, brandName: "Demo Studio", slug: "demo-studio", logoUrl }}
          user={{ id: OWNER, email: "owner@studio.test", user_metadata: {} }}
          profile={{ id: OWNER, fullName: "Demo Owner", avatarUrl: profileAvatar }}
        />
      </SidebarProvider>
    );

  it("shows the member's photo from R2, or the studio's logo when they have none", () => {
    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", CDN);
    expect(header(PHOTO_KEY)).toContain(`src="${CDN}/${PHOTO_KEY}"`);
    expect(header(null, LOGO_KEY)).toContain(`src="${CDN}/${LOGO_KEY}"`);
  });

  it("still shows a photo stored as a data URL", () => {
    expect(header(OLD_PHOTO)).toContain(`src="${OLD_PHOTO}"`);
  });
});

describe("the branding settings", () => {
  const settings = (logoUrl: string | null, avatarUrl: string | null) =>
    renderToStaticMarkup(
      <BrandingClient
        workspace={{ id: WS, brandName: "Demo Studio", slug: "demo-studio", logoUrl, accentColor: "#f5551d" }}
        portfolio={{ id: PORTFOLIO, title: "Demo Studio Portfolio" }}
        features={{ branding: true }}
        userProfile={{ id: OWNER, fullName: "Demo Owner", avatarUrl } as any}
      />
    );

  it("previews the stored logo and photo from R2", () => {
    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", CDN);
    const html = settings(LOGO_KEY, `${CDN}/${PHOTO_KEY}`);
    expect(html).toContain(`src="${CDN}/${LOGO_KEY}"`);
    expect(html).toContain(`src="${CDN}/${PHOTO_KEY}"`);
    expect(html).not.toContain("data:image");
  });

  it("still previews a logo and photo stored as data URLs", () => {
    const html = settings(OLD_LOGO, OLD_PHOTO);
    expect(html).toContain(`src="${OLD_LOGO}"`);
    expect(html).toContain(`src="${OLD_PHOTO}"`);
  });
});
