import { isInSilo } from "@/core/entities/delivery";
import type { ClientRoom } from "@/core/security/client-room";
import { loadRoomAssets, signRoomCover, ROOM_PAGE_SIZE } from "@/lib/client-room/content";
import { resolveMediaUrl } from "@/lib/media";
import { recordRoomOpen } from "@/app/actions/deliveries/link-activity";
import { DeliveryRoomClient } from "./delivery-room-client";
import { DeliveryExpiredScreen } from "./_components/delivery-expired-screen";

/**
 * The client room for a visitor the room gate has already looked up (core/security/client-room.ts):
 * /deliver/<share token>, and /demo for the site's demo room. Nothing about the delivery's contents
 * (files, comments, description, client name, cover) is loaded until the room is open for this
 * visitor. Passcodes are entered in the dialog, never in the URL.
 */
export async function ClientRoomPage({ room }: { room: ClientRoom }) {
  const { delivery, services } = room;
  // Locked: only what the passcode screen shows. Open: the room's files, signed for this visitor.
  // Everything is read at once: the files don't depend on the branding or the plan.
  const isLocked = !room.canView;
  const [workspace, workspaceFeatures, portfolio, roomPage, cover, profile] = await Promise.all([
    services.workspace.getWorkspaceById(delivery.workspaceId),
    services.subscription.getFeatures(delivery.workspaceId),
    services.portfolio.getPortfolioByWorkspace(delivery.workspaceId).catch(() => null),
    // The first page of files; the room asks for more as the client scrolls.
    isLocked ? null : loadRoomAssets(room, { page: 1, limit: ROOM_PAGE_SIZE }),
    isLocked ? null : signRoomCover(room),
    !isLocked && room.member ? services.profile.getProfile(room.member.userId).catch(() => null) : null,
    // A guest's visit counts on their link (saved after the response).
    isLocked ? undefined : recordRoomOpen(room).catch(() => undefined),
  ]);
  const branding = {
    brandName: workspace?.brandName || "Studio Workspace",
    slug: workspace?.slug || "studio",
    // The stored logo (an R2 location, or an older data URL) as a URL the visitor's browser loads.
    logoUrl: resolveMediaUrl(workspace?.logoUrl) || null,
    accentColor: workspace?.accentColor || "#f5551d",
  };
  // A suspended studio's portfolio is closed too (it would only lead to a 404).
  const portfolioUrl =
    portfolio?.isPublished && !room.suspended ? `/p/${portfolio.slug || branding.slug}` : undefined;

  // In The Silo the files aren't here for anyone, members included: the room would look empty.
  if ((!room.canView || isInSilo(delivery)) && (room.state === "expired" || room.state === "unavailable" || room.state === "revoked")) {
    return (
      <DeliveryExpiredScreen
        title={delivery.title}
        expiresAt={delivery.expiresAt ?? null}
        workspace={branding}
        portfolioUrl={portfolioUrl}
        reason={room.state}
        // Not for a suspended studio: it can't bring anything back.
        silo={
          room.state === "unavailable" && !room.suspended && isInSilo(delivery)
            ? delivery.siloStatus === "restoring"
              ? "restoring"
              : "archived"
            : null
        }
      />
    );
  }

  const canWatermark = Boolean(workspaceFeatures?.watermark);
  const effectiveWatermark = canWatermark && Boolean(delivery.appearance?.watermarkMedia ?? delivery.isWatermarked);

  const initialAssets = roomPage?.assets ?? [];

  return (
    <DeliveryRoomClient
      delivery={{
        id: delivery.id,
        workspaceId: delivery.workspaceId,
        title: delivery.title,
        description: isLocked ? null : delivery.description,
        shareToken: delivery.shareToken,
        status: delivery.status,
        isDownloadAllowed: room.canDownload,
        isCommentAllowed: isLocked ? false : room.canComment,
        // Demo visitors try approvals in their browser (the server refuses them anyway).
        isApproveAllowed: room.isDemo || room.canApprove,
        isWatermarked: effectiveWatermark,
        appearance: {
          ...delivery.appearance,
          coverThumbnailUrl: cover,
          watermarkMedia: effectiveWatermark,
        },
        approvedAt: isLocked ? null : delivery.approvedAt,
        approvedByName: isLocked ? null : delivery.approvedByName,
        expiresAt: delivery.expiresAt,
        location: isLocked ? null : delivery.location,
        deliveryDate: isLocked ? null : delivery.deliveryDate,
        createdAt: delivery.createdAt,
      }}
      workspace={{ ...branding, whatsappNumber: isLocked ? null : portfolio?.whatsappNumber || null }}
      clientName={roomPage?.clientName ?? null}
      brandingLocation={isLocked ? null : portfolio?.stats?.location || null}
      initialAssets={initialAssets}
      initialHasMore={roomPage?.hasMore ?? false}
      initialTotals={roomPage?.totals ?? null}
      isPasscodeProtected={Boolean(delivery.passcodeHash)}
      isInitiallyUnlocked={!isLocked}
      currentUser={
        room.member
          ? {
              id: room.member.userId,
              name: profile?.fullName || room.member.email?.split("@")[0] || null,
              email: room.member.email,
            }
          : null
      }
      isWorkspaceMember={room.member !== null}
      whiteLabel={Boolean(workspaceFeatures?.white_label)}
      demoMode={room.isDemo ? (room.member ? "member" : "visitor") : null}
    />
  );
}
