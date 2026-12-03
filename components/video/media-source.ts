/**
 * Whether a media URL is a still image, by its extension. Kept apart from the video player so
 * code that only needs this check doesn't pull the player (video.js, hls.js) into its bundle.
 */
export function isImageSource(url?: string): boolean {
  if (!url) return false;
  const clean = url.toLowerCase().split("?")[0];
  return (
    clean.endsWith(".jpg") ||
    clean.endsWith(".jpeg") ||
    clean.endsWith(".png") ||
    clean.endsWith(".webp") ||
    clean.endsWith(".avif") ||
    clean.includes("unsplash.com")
  );
}
