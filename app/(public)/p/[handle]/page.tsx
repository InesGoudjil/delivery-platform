import type { Metadata } from "next";
import { cache } from "react";
import { getServerAdminServices } from "@/core/server";
import { resolveMediaUrl, resolveThumbnailUrl } from "@/lib/media";
import {
  PortfolioAsset,
  PortfolioProject,
  FilmmakerProfile,
  PortfolioExperienceItem,
  PublicFeaturedItem,
} from "@/lib/portfolio-data";
import { PortfolioProvider } from "./_components/portfolio-context";
import { PortfolioHeader } from "./_components/portfolio-header";
import { PortfolioHero } from "./_components/portfolio-hero";
import { LatestWork } from "./_components/latest-work";
import { PortfolioAbout } from "./_components/portfolio-about";
import { PortfolioCta } from "./_components/portfolio-cta";
import { PortfolioFooter } from "./_components/portfolio-footer";
import { PortfolioModals } from "./_components/portfolio-modals";
import { AmbientBackground } from "@/components/ui/ambient-background";
import { AccentThemeProvider } from "@/components/theme/accent-theme-provider";
import { notFound } from "next/navigation";
import { createScopedLogger } from "@/lib/logger";
import { presignPrivateMediaUrl } from "@/lib/media-server";
import { numericAspectRatio } from "@/lib/media-ratios";
import { isR2KeyInWorkspace, parseStoredMedia } from "@/lib/storage/keys";
import type { IStorageProvider } from "@/core/providers/storage";
import type { AssetVersion } from "@/core/entities/asset";

const log = createScopedLogger({ page: "PublicPortfolio" });

// Rendered on every request. Private files shown here (pieces published from a delivery) are
// signed for 6 hours, and a cached page can be served long after it was rendered (the cache
// serves the old copy while it re-renders), so its links could already have expired.
export const dynamic = "force-dynamic";
const SIGNED_URL_SECONDS = 6 * 60 * 60;
/** Shape used when a file's stored aspect ratio can't be read (the column defaults to 16:9). */
const DEFAULT_ASSET_RATIO = 16 / 9;

/**
 * A stored media value as a URL a visitor can load: private files of this workspace are
 * signed for a few hours, public files and Stream videos pass through, and anything that
 * points outside this workspace is dropped.
 */
async function publicMediaUrl(value: string | null | undefined, storage: IStorageProvider, workspaceId: string) {
  const parsed = parseStoredMedia(value);
  if (!parsed) return "";
  if (parsed.kind === "r2") {
    if (!isR2KeyInWorkspace(parsed.key, workspaceId)) return "";
    if (parsed.visibility === "private") {
      return presignPrivateMediaUrl(parsed.key, storage, { workspaceId, expiresInSeconds: SIGNED_URL_SECONDS });
    }
  }
  return resolveMediaUrl(value);
}

interface PageProps {
  params: Promise<{ handle: string }>;
}

/**
 * The workspace at this handle (its slug, or its portfolio's slug) and its portfolio, when the
 * portfolio is published and the studio isn't suspended; otherwise null. Cached per request, so
 * the metadata and the page share one lookup.
 */
const findPublishedPortfolio = cache(async (handle: string) => {
  const services = await getServerAdminServices({ area: "portfolio" });
  let workspace = await services.workspace.getWorkspaceBySlug(handle).catch(() => null);
  let portfolio = workspace ? await services.portfolio.getPortfolioByWorkspace(workspace.id).catch(() => null) : null;
  if (!workspace) {
    const publicView = await services.portfolio.getPublicPortfolio(handle).catch(() => null);
    if (publicView) {
      workspace = await services.workspace.getWorkspaceById(publicView.workspaceId).catch(() => null);
      portfolio = workspace ? await services.portfolio.getPortfolioByWorkspace(workspace.id).catch(() => null) : null;
    }
  }
  // A suspended studio's portfolio is gone for visitors, like an unpublished one.
  if (!workspace || !portfolio || !portfolio.isPublished || workspace.suspendedAt) return null;
  return { services, workspace, portfolio };
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { handle } = await params;
  try {
    const found = await findPublishedPortfolio(handle);
    if (!found) {
      return { title: "Portfolio | CineSpace", robots: { index: false, follow: false } };
    }
    const { workspace, portfolio } = found;

    const title = workspace?.brandName
      ? `${workspace.brandName} — Portfolio`
      : portfolio?.title || `${handle.charAt(0).toUpperCase() + handle.slice(1)} — Portfolio`;
    const description =
      portfolio?.bio || `${title} showcase and visual portfolio.`;
    // Link previews are cached by other sites: only public images, never signed private ones.
    const coverValue =
      portfolio?.appearance?.heroCover?.thumbnailUrl ||
      portfolio?.appearance?.heroCover?.mediaUrl ||
      portfolio?.coverAssetUrl;
    const cover = parseStoredMedia(coverValue);
    const coverUrl =
      (cover?.kind === "r2" && cover.visibility === "public" && workspace && isR2KeyInWorkspace(cover.key, workspace.id)
        ? resolveMediaUrl(coverValue)
        : "") || "/images/hero.jpg";

    return {
      title: `${title} | CineSpace`,
      description,
      openGraph: {
        title,
        description,
        images: [{ url: coverUrl, width: 1200, height: 630, alt: title }],
      },
    };
  } catch {
    return {
      title: `${handle.charAt(0).toUpperCase() + handle.slice(1)} — Portfolio | CineSpace`,
      description: "Visual portfolio and commercial showcase.",
    };
  }
}

export default async function PublicPortfolioPage({ params }: PageProps) {
  const { handle } = await params;

  // 1. The workspace by its slug, or by its portfolio's slug. Only published portfolios.
  const found = await findPublishedPortfolio(handle);
  if (!found) notFound();
  const { services, workspace, portfolio } = found;
  const workspaceId = workspace.id;
  const storage = services.storage;

  // 2. Published showcase projects of this portfolio, the standalone pieces, the plan's features
  //    and the owner's profile (their photo), all at once.
  const ownerProfileLoad = workspace.ownerId
    ? services.profile.getProfile(workspace.ownerId).catch((err) => {
        log.warn({ err, ownerId: workspace.ownerId }, "Could not load owner profile avatar");
        return null;
      })
    : Promise.resolve(null);
  let dbProjects: any[] = [];
  let standaloneAssets: any[] = [];
  let workspaceFeatures: any = null;
  try {
    const [pProjects, pieces, features] = await Promise.all([
      services.project.listPortfolioProjects(portfolio.id),
      services.asset.listPortfolioAssets(workspaceId),
      services.subscription.getFeatures(workspaceId),
    ]);
    dbProjects = pProjects.filter((p: any) => p.isPublished !== false && p.workspaceId === workspaceId);
    standaloneAssets = pieces;
    workspaceFeatures = features;
  } catch (err: any) {
    log.warn({ err, workspaceId }, "Notice fetching portfolio projects and pieces");
  }

  const realProjects: PortfolioProject[] = [];
  const standalonePortfolioAssets: PortfolioAsset[] = [];
  const projectLinkedAssets: PortfolioAsset[] = [];

  // 3. The files linked to every project and the active version of every file, in a few queries
  //    for the whole page (not a few per project and one per file).
  const [projectsWithAssets, pieceVersions] = await Promise.all([
    services.project.withProjectAssets(dbProjects).catch((err) => {
      log.warn({ err, workspaceId }, "Could not load the files of the portfolio's projects");
      return null;
    }),
    services.asset.getActiveVersions(standaloneAssets.map((a: any) => a.id)).catch((err) => {
      log.warn({ err, workspaceId }, "Could not load the versions of the portfolio's pieces");
      return new Map<string, AssetVersion>();
    }),
  ]);

  //    Each project shows only the files linked to it (project_assets), never the rest of
  //    its source delivery, and nothing in Trash or from another workspace.
  for (const [index, p] of dbProjects.entries()) {
    const assets = (projectsWithAssets?.[index]?.assets ?? []).filter(
      (a: any) => a?.workspaceId === workspaceId && !a.isArchived
    );

    const projectAssetIds: string[] = [];
    for (const a of assets) {
      const activeVersion = a.activeVersion ?? null;
      const isStill = a.type === "photo_gallery" || a.category === "still";
      const rawMedia = await publicMediaUrl(
        activeVersion?.hlsManifestUrl || activeVersion?.rawFileUrl || activeVersion?.thumbnailUrl,
        storage,
        workspaceId
      );
      const thumb = await publicMediaUrl(activeVersion?.thumbnailUrl, storage, workspaceId);
      const rawThumb = resolveThumbnailUrl(thumb, rawMedia, isStill);

      const ar = numericAspectRatio(a.aspectRatio) ?? DEFAULT_ASSET_RATIO;

      let tc = "—";
      if (activeVersion?.durationSeconds) {
        const mins = Math.floor(activeVersion.durationSeconds / 60);
        const secs = Math.floor(activeVersion.durationSeconds % 60);
        tc = `${mins}:${secs < 10 ? "0" : ""}${secs}`;
      }

      projectLinkedAssets.push({
        id: a.id,
        kind: isStill ? "still" : "film",
        cat: p.clientName || p.category || p.title,
        title: a.title || (isStill ? "Photo Still" : "Film Cut"),
        desc: p.description || `${a.title} from ${p.title}`,
        ar,
        tc,
        image: rawThumb || rawMedia || "/images/hero.jpg",
        videoUrl: isStill ? undefined : rawMedia || undefined,
        resolution: isStill ? "High Res" : "HD 60fps",
      });
      projectAssetIds.push(a.id);
    }

    const projectCover =
      (await publicMediaUrl(p.coverAssetUrl, storage, workspaceId)) ||
      (projectAssetIds.length > 0 ? projectLinkedAssets.find((a) => a.id === projectAssetIds[0])?.image : "") ||
      "/images/hero.jpg";

    realProjects.push({
      id: p.id,
      title: p.title,
      client: p.clientName || p.category || p.title,
      desc: p.description || `A cinematic showcase project featuring ${p.title}.`,
      // Only what the studio entered: these used to default to a demo year and country.
      date: p.year || "",
      location: p.location || "",
      cover: projectAssetIds[0] || p.id,
      coverImage: projectCover,
      tc: `${projectAssetIds.length} ${projectAssetIds.length === 1 ? "asset" : "assets"}`,
      assetIds: projectAssetIds,
    });
  }

  // 4. Standalone pieces (explicitly marked as portfolio pieces, in curated sort_order)
  for (const a of standaloneAssets) {
    const activeVersion = pieceVersions.get(a.id) ?? null;
    const isStill = a.type === "photo_gallery" || a.category === "still";
    const rawMedia = await publicMediaUrl(
      activeVersion?.hlsManifestUrl || activeVersion?.rawFileUrl || activeVersion?.thumbnailUrl,
      storage,
      workspaceId
    );
    const thumb = await publicMediaUrl(activeVersion?.thumbnailUrl, storage, workspaceId);
    const rawThumb = resolveThumbnailUrl(thumb, rawMedia, isStill);

    const ar = numericAspectRatio(a.aspectRatio) ?? DEFAULT_ASSET_RATIO;

    let tc = "—";
    if (activeVersion?.durationSeconds) {
      const mins = Math.floor(activeVersion.durationSeconds / 60);
      const secs = Math.floor(activeVersion.durationSeconds % 60);
      tc = `${mins}:${secs < 10 ? "0" : ""}${secs}`;
    }

    standalonePortfolioAssets.push({
      id: a.id,
      kind: isStill ? "still" : "film",
      cat: a.category || (isStill ? "Stills" : "Films"),
      title: a.title || (isStill ? "Photo Still" : "Film Cut"),
      desc: `Visual showcase piece — ${a.title}`,
      ar,
      tc,
      image: rawThumb || rawMedia || "/images/hero.jpg",
      videoUrl: isStill ? undefined : rawMedia || undefined,
      resolution: isStill ? "High Res" : "HD 60fps",
    });
  }

  // Standalone pieces come first in their curated editor order, followed by project-linked assets.
  const realAssets: PortfolioAsset[] = [...standalonePortfolioAssets, ...projectLinkedAssets];

  // 7. Real Experience from Database Entity
  const realExperiences: PortfolioExperienceItem[] = (
    portfolio?.experience && Array.isArray(portfolio.experience) && portfolio.experience.length > 0
      ? portfolio.experience
      : []
  ).map((exp: any, idx: number) => ({
    id: exp.id || `exp_${idx}`,
    role: exp.role || "Director / Cinematographer",
    company: exp.company || "Brand Production",
    period: exp.years || exp.period || "Present",
    location: exp.location || undefined,
    category: exp.category || undefined,
    description: exp.description || "",
  }));

  // 8. Dynamic Projects & Assets Resolution
  const finalProjects = realProjects;
  const finalAssets = realAssets;

  // 9. Build Ordered Featured Items List from Appearance Settings
  const featuredItemIds: string[] = Array.isArray(portfolio?.appearance?.featuredItemIds)
    ? portfolio.appearance.featuredItemIds
    : [];

  const featuredItems: PublicFeaturedItem[] = [];

  for (const id of featuredItemIds) {
    const project = finalProjects.find((p) => String(p.id) === String(id));
    if (project) {
      featuredItems.push({
        id: String(project.id),
        title: project.title,
        category: project.client || "Commercial Project",
        type: "project",
        thumbnailUrl: project.coverImage,
        project,
      });
      continue;
    }

    const asset = finalAssets.find((a) => String(a.id) === String(id));
    if (asset) {
      featuredItems.push({
        id: String(asset.id),
        title: asset.title,
        category: asset.cat || (asset.kind === "still" ? "Photo Still" : "Film Cut"),
        type: asset.kind === "still" ? "still" : "film",
        thumbnailUrl: asset.image,
        videoUrl: asset.videoUrl,
        aspectRatio: asset.ar?.toString(),
        asset,
      });
    }
  }

  // If no items are explicitly pinned yet, provide a sensible default highlight
  if (featuredItems.length === 0) {
    if (finalProjects.length > 0) {
      const p = finalProjects[0];
      featuredItems.push({
        id: String(p.id),
        title: p.title,
        category: p.client || "Commercial Project",
        type: "project",
        thumbnailUrl: p.coverImage,
        project: p,
      });
    } else if (finalAssets.length > 0) {
      const a = finalAssets[0];
      featuredItems.push({
        id: String(a.id),
        title: a.title,
        category: a.cat || (a.kind === "still" ? "Photo Still" : "Film Cut"),
        type: a.kind === "still" ? "still" : "film",
        thumbnailUrl: a.image,
        videoUrl: a.videoUrl,
        aspectRatio: a.ar?.toString(),
        asset: a,
      });
    }
  }

  // 10. Profile, Branding, and Cover Resolution
  const brandName =
    workspace?.brandName || (handle.charAt(0).toUpperCase() + handle.slice(1));

  // Distinct Brand Logo (Workspace level)
  const brandLogo = workspace?.logoUrl ? resolveMediaUrl(workspace.logoUrl) : null;

  // Distinct Filmmaker Avatar (Owner user_profile level)
  const ownerProfile = await ownerProfileLoad;
  const ownerAvatarUrl: string | null = ownerProfile?.avatarUrl ? resolveMediaUrl(ownerProfile.avatarUrl) : null;

  const filmmakerAvatar = ownerAvatarUrl || brandLogo || "";
  const heroCover = portfolio?.appearance?.heroCover || null;
  // The hero can be a file picked from a delivery: sign private ones like any other piece.
  const heroMediaUrl = await publicMediaUrl(heroCover?.mediaUrl, storage, workspaceId);
  const heroThumbUrl = await publicMediaUrl(heroCover?.thumbnailUrl || heroCover?.mediaUrl, storage, workspaceId);
  // The hero component reads the cover's own fields, so it gets them signed too: the stored
  // values of a file picked from a delivery are private (/api/media/private/…), which answers
  // 401 to anyone outside the studio, so visitors saw a black hero.
  const visitorHeroCover = heroCover
    ? {
        ...heroCover,
        mediaUrl: heroCover.mediaUrl ? heroMediaUrl || null : null,
        thumbnailUrl: heroCover.thumbnailUrl ? heroThumbUrl || null : null,
      }
    : null;
  const portfolioCoverUrl = await publicMediaUrl(portfolio?.coverAssetUrl, storage, workspaceId);

  const coverSelected =
    (heroCover?.mediaUrl ? heroMediaUrl || null : null) ||
    portfolioCoverUrl ||
    featuredItems[0]?.thumbnailUrl ||
    (finalProjects.length > 0 ? finalProjects[0].coverImage : "") ||
    (finalAssets.length > 0 ? finalAssets[0].image : "") ||
    "/images/hero.jpg";

  const filmsCount = finalAssets.filter((a) => a.kind === "film").length;
  const projectsCount = finalProjects.length;

  const profile: FilmmakerProfile = {
    name: brandName,
    handle: workspace?.slug || handle,
    title: portfolio?.title || `${brandName} Portfolio`,
    avatar: filmmakerAvatar,
    logoUrl: brandLogo,
    heroCover: visitorHeroCover,
    bio:
      portfolio?.bio ||
      `${brandName} is a creative production studio specializing in commercial visual storytelling and cinematic delivery.`,
    tagline: "Commercial Films & Visual Storytelling",
    heroImage: coverSelected,
    featuredProjectId: heroCover?.assetId || featuredItems[0]?.id || finalProjects[0]?.id || finalAssets[0]?.id || undefined,
    stats: {
      filmsDelivered: portfolio?.stats?.projects || (filmsCount > 0 ? `${filmsCount}` : projectsCount > 0 ? `${projectsCount}` : "0"),
      experienceYears: portfolio?.stats?.years || "—",
      based: portfolio?.stats?.location || "Global",
    },
    experience: realExperiences,
    whatsappNumber: portfolio?.whatsappNumber || "",
    email: `${workspace?.slug || handle}@cinespace.pro`,
    cta: {
      title: "LET'S CREATE\nTOGETHER.",
      subtitle: "Brand films, commercial campaigns, and launch content.",
      image: "/images/hero.jpg",
    },
    accentColor:workspace?.accentColor
  };

  // Display showcase projects (prioritizing featured projects first)
  const projectsToDisplay = [...finalProjects].sort((a, b) => {
    const aFeat = featuredItemIds.includes(String(a.id));
    const bFeat = featuredItemIds.includes(String(b.id));
    if (aFeat && !bFeat) return -1;
    if (!aFeat && bFeat) return 1;
    return 0;
  });

  // Display project assets and standalone video/still assets (prioritizing featured items first)
  const assetsToDisplay = [...finalAssets].sort((a, b) => {
    const aFeat = featuredItemIds.includes(String(a.id));
    const bFeat = featuredItemIds.includes(String(b.id));
    if (aFeat && !bFeat) return -1;
    if (!aFeat && bFeat) return 1;
    return 0;
  });

  // If heroCover is set, synthesize a primaryFeatured item from it
  let primaryFeatured: PublicFeaturedItem | null = null;
  if (heroCover && heroCover.mediaUrl) {
    const matchedAsset = finalAssets.find((a) => String(a.id) === String(heroCover.assetId));
    primaryFeatured = {
      id: String(heroCover.assetId || "hero_cover"),
      title: heroCover.title || (matchedAsset?.title) || brandName,
      category: heroCover.category || (heroCover.type === "video" ? "Featured Film" : "Featured Still"),
      type: heroCover.type === "still" ? "still" : "film",
      thumbnailUrl: heroThumbUrl,
      videoUrl: heroCover.type === "video" ? heroMediaUrl || undefined : undefined,
      aspectRatio: heroCover.aspectRatio,
      asset: matchedAsset || {
        id: heroCover.assetId || "hero_cover",
        kind: heroCover.type === "still" ? "still" : "film",
        cat: heroCover.category || "Featured Cut",
        title: heroCover.title || brandName,
        desc: "",
        ar: heroCover.aspectRatio === "21:9" ? 21 / 9 : 16 / 9,
        tc: "",
        image: heroThumbUrl,
        videoUrl: heroCover.type === "video" ? heroMediaUrl || undefined : undefined,
      },
    };
  } else if (featuredItems.length > 0) {
    primaryFeatured = featuredItems[0];
  }

  const featuredProject =
    (primaryFeatured?.type === "project" && primaryFeatured.project) ||
    projectsToDisplay.find((p) => p.id === profile.featuredProjectId) ||
    projectsToDisplay[0] ||
    null;
  const featuredAsset =
    (primaryFeatured?.type !== "project" && primaryFeatured?.asset) ||
    assetsToDisplay.find((a) => a.id === featuredProject?.cover) ||
    assetsToDisplay[0] ||
    null;

  return (
    <AccentThemeProvider initialAccent={workspace?.accentColor || "#f5551d"}>
      <PortfolioProvider
        profile={profile}
        projects={projectsToDisplay}
        assets={assetsToDisplay}
        appearance={portfolio?.appearance}
        primaryFeatured={primaryFeatured}
      >
        {/* The first screen is header + gap + hero + gap. The header's row height and the gap
            (the same as the page's side padding) are set here; the hero sizes itself from them. */}
        <div className="min-h-screen bg-[#0a0a0b] text-[#f6f3ec] font-sans antialiased selection:bg-primary selection:text-primary-foreground relative [--portfolio-header-h:4rem] sm:[--portfolio-header-h:5rem] [--portfolio-gap:1rem] sm:[--portfolio-gap:1.5rem] lg:[--portfolio-gap:2rem]">
          <AmbientBackground variant="subtle" showNoise={false} accentColor={workspace?.accentColor || undefined} />
          <div className="relative z-10">
            {/* 🎬 1. TOP NAVIGATION HEADER (Server Component) */}
            <PortfolioHeader profile={profile} />

            {/* MAIN BODY */}
            <main className="w-full px-4 sm:px-6 lg:px-8 pt-(--portfolio-gap) pb-20">
              {/* 🌟 2. HERO / FEATURED HIGHLIGHT (Server Component) */}
              <PortfolioHero
                profile={profile}
                primaryFeatured={primaryFeatured}
                featuredProject={featuredProject}
                featuredAsset={featuredAsset}
              />

              {/* The gap under the hero is the same as the gap above it. */}
              <div className="mt-(--portfolio-gap) space-y-16 sm:space-y-24">
                {/* 📁 3. LATEST WORK & FILTER SEGMENTS (Client Component) */}
                <LatestWork
                  projects={projectsToDisplay}
                  assets={assetsToDisplay}
                  appearance={portfolio?.appearance}
                />

                {/* 👤 4. ABOUT SECTION (Server Component) */}
                <PortfolioAbout profile={profile} />

                {/* 🎬 5. END CTA BANNER (Server Component) */}
                <PortfolioCta profile={profile} />
              </div>
            </main>

            {/* 📜 6. FOOTER (Server Component) */}
            <PortfolioFooter
              profile={profile}
              whiteLabel={Boolean(workspaceFeatures?.white_label)}
            />

            {/* 🪟 7. INTERACTIVE MODALS (Client Component) */}
            <PortfolioModals />
          </div>
        </div>
      </PortfolioProvider>
    </AccentThemeProvider>
  );
}
