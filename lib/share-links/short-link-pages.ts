/**
 * What the short-link route (/r/<code>) answers with. Every answer is private, uncached and kept
 * out of search engines. The pages are static HTML in English and Arabic, with no script, no
 * analytics and nothing about the room: every dead link gets exactly the same page, so a code
 * says nothing about the room behind it.
 */

const COMMON_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STYLE = [
  ":root{color-scheme:dark}",
  "*{box-sizing:border-box}",
  "body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:#0a0a0b;color:#f6f3ec;",
  'font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic","Geeza Pro",Tahoma,sans-serif}',
  "main{width:100%;max-width:420px;padding:28px 24px;border-radius:24px;background:#141416;border:1px solid rgba(255,255,255,.1);text-align:center}",
  "section+section{margin-top:20px;padding-top:20px;border-top:1px solid rgba(255,255,255,.08)}",
  "h1{margin:0 0 6px;font-size:18px;line-height:1.35}",
  "p{margin:0;color:#8e8e93;font-size:14px}",
].join("");

interface Wording {
  heading: string;
  body: string;
}

function html(title: string, en: Wording, ar: Wording, extraHead = ""): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${title}</title>`,
    extraHead,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    "<main>",
    `<section lang="en"><h1>${en.heading}</h1><p>${en.body}</p></section>`,
    `<section lang="ar" dir="rtl"><h1>${ar.heading}</h1><p>${ar.body}</p></section>`,
    "</main>",
    "</body>",
    "</html>",
  ].join("");
}

export const DEAD_LINK_HTML = html(
  "Link not available",
  { heading: "This link isn't active", body: "Ask the person who sent it for a new one." },
  { heading: "هذا الرابط غير نشط", body: "اطلب رابطًا جديدًا من الشخص الذي أرسله إليك." }
);

export const TRY_AGAIN_HTML = html(
  "Try again shortly",
  { heading: "This link can't open right now", body: "Please wait a few minutes, then try it again." },
  { heading: "تعذّر فتح هذا الرابط الآن", body: "يُرجى الانتظار بضع دقائق، ثم المحاولة مرة أخرى." }
);

/** For link-preview bots: the card a chat shows under the link. Nothing about the room. */
export const PREVIEW_CARD_HTML = html(
  "Private review link",
  { heading: "Private review link", body: "Open the link to see the delivery." },
  { heading: "رابط مراجعة خاص", body: "افتح الرابط لعرض التسليم." },
  [
    '<meta property="og:type" content="website">',
    '<meta property="og:title" content="Private review link · رابط مراجعة خاص">',
    '<meta property="og:description" content="Open the link to see the delivery. افتح الرابط لعرض التسليم.">',
    '<meta name="twitter:card" content="summary">',
  ].join("")
);

function page(status: number, body: string, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": PAGE_CSP,
      ...extraHeaders,
    },
  });
}

/** 404 for every code that opens nothing, whatever the reason. */
export function deadLinkResponse(): Response {
  return page(404, DEAD_LINK_HTML);
}

/** 429 (too many requests) or 503 (the link couldn't be looked up): the same page, with Retry-After. */
export function tryAgainResponse(status: 429 | 503, retryAfterSeconds: number): Response {
  return page(status, TRY_AGAIN_HTML, { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) });
}

export function previewCardResponse(): Response {
  return page(200, PREVIEW_CARD_HTML);
}

/**
 * 307 to the room. Relative, so no host from the request is ever used, and never 301 or 308:
 * browsers keep those, and an old short link must stop working the moment the link changes.
 */
export function redirectToRoomResponse(token: string): Response {
  return new Response(null, {
    status: 307,
    headers: { ...COMMON_HEADERS, Location: `/deliver/${encodeURIComponent(token)}` },
  });
}
