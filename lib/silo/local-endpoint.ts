/** True for an http(s) address on this machine. */
export function isLoopbackUrl(value: string | null | undefined): boolean {
  try {
    const url = new URL(value ?? "");
    return /^https?:$/.test(url.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Archiving deletes the originals. With an emulator as the archive, the only copy left would be in a
 * container, so it's allowed only when the originals and the database are on this machine too, and
 * never in production. Without an emulator (no endpoint), real AWS is used.
 */
export function isSiloEndpointAllowed(config: {
  AWS_SILO_ENDPOINT?: string;
  CLOUDFLARE_R2_ENDPOINT?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
}): boolean {
  if (!config.AWS_SILO_ENDPOINT?.trim()) return true;
  return (
    process.env.NODE_ENV !== "production" &&
    isLoopbackUrl(config.AWS_SILO_ENDPOINT) &&
    isLoopbackUrl(config.CLOUDFLARE_R2_ENDPOINT) &&
    isLoopbackUrl(config.NEXT_PUBLIC_SUPABASE_URL)
  );
}
