-- Client room totals in one query.
--
-- The client room now loads its files a page at a time (lib/client-room/content.ts), so the
-- numbers it shows for the whole delivery (files, approved, videos, photos, total size) can't be
-- worked out from the files in the browser any more. This counts them in the database.
--
-- What counts matches what the room shows (mapRoomAssets): files not in Trash, of the delivery's
-- own workspace. Guests don't see a file until one of its versions is confirmed (not "pending" or
-- "failed"); members see every file (p_include_unconfirmed). The size is each counted file's
-- active version, as the room's "total size" always was.
--
-- Called by the server with the service role after the room gate (core/security/client-room.ts),
-- never by browsers.

CREATE OR REPLACE FUNCTION public.delivery_room_totals(p_delivery uuid, p_include_unconfirmed boolean DEFAULT false)
RETURNS TABLE (
  total_count bigint,
  approved_count bigint,
  video_count bigint,
  photo_count bigint,
  total_size_bytes bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE a.is_approved IS TRUE)::bigint,
    count(*) FILTER (WHERE a.type = 'video')::bigint,
    count(*) FILTER (WHERE a.type = 'photo_gallery')::bigint,
    COALESCE(sum(av.file_size_bytes), 0)::bigint
  FROM public.assets a
  JOIN public.deliveries d ON d.id = a.delivery_id AND d.workspace_id = a.workspace_id
  LEFT JOIN public.asset_versions av ON av.asset_id = a.id AND av.is_active_version = true
  WHERE a.delivery_id = p_delivery
    AND a.is_archived = false
    AND (
      p_include_unconfirmed
      OR EXISTS (
        SELECT 1 FROM public.asset_versions v
        WHERE v.asset_id = a.id
          AND v.transcoding_status IS DISTINCT FROM 'pending'
          AND v.transcoding_status IS DISTINCT FROM 'failed'
      )
    )
$$;

REVOKE ALL ON FUNCTION public.delivery_room_totals(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delivery_room_totals(uuid, boolean) TO service_role;
