/**
 * Link-preview and search crawlers, by names in their User-Agent that browsers never send.
 *
 * The short-link route (/r/<code>) gives them a generic "Private review link" card instead of
 * the room, for every well-formed code: no token, no database lookup, and no false "opened" on
 * the link. In-app browsers (Facebook, Instagram, LinkedIn, Telegram and others) send their own
 * names, and those are deliberately not listed.
 *
 * This isn't a security check. A bot that claims to be a browser is treated as one, which is no
 * worse than the long link.
 */
const PREVIEW_BOTS: RegExp[] = [
  // WhatsApp's link previews start with it. WhatsApp opens links in the phone's own browser.
  /^WhatsApp\//i,
  // Facebook, Messenger and Instagram previews; iMessage sends these names too.
  /facebookexternalhit|Facebot/i,
  /Twitterbot/i,
  /Slackbot|Slack-ImgProxy/i,
  /TelegramBot/i,
  /Discordbot/i,
  /LinkedInBot/i,
  // Skype and Microsoft Teams.
  /SkypeUriPreview/i,
  /Pinterestbot|redditbot|Embedly|Iframely|vkShare|Bluesky Cardyb|Mastodon\//i,
  /Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|Applebot|bingbot|BingPreview|DuckDuckBot|YandexBot|Baiduspider/i,
];

export function isPreviewBot(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return PREVIEW_BOTS.some((pattern) => pattern.test(userAgent));
}
