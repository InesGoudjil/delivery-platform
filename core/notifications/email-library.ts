/**
 * The CineSpace email library (CineSpace Email Library.pdf, 11 Nov 2026): the client's copy,
 * with {{variables}} filled in when an email is sent.
 *
 * Only the emails wired to a trigger are here. The rest are added as they're built (see
 * plans/email-library-analysis-2026-11-13.md). Copy changes come from the client: change the
 * wording here and nowhere else. Lines marked "not in the library" are ours; confirm them.
 *
 * Placeholders: `{{name}}`. A `required` value must be filled or the send stops, so a raw
 * placeholder never reaches an inbox. A block with `when` is left out when that value is empty.
 */

export type LibraryEmailId =
  | "waitlist-welcome"
  | "waitlist-confirmation"
  | "waitlist-invite"
  | "waitlist-reminder"
  | "account-setup"
  | "second-client-link"
  | "cut-approved"
  | "team-invite"
  | "client-review-link"
  | "client-new-version"
  | "client-reply"
  | "client-approval"
  | "client-comment"
  | "yearly-renewal"
  | "payment-failed"
  | "payment-failed-final"
  | "plan-changed"
  | "plan-cancelled"
  | "seats-over"
  | "silo-archived"
  | "silo-ready"
  | "silo-failed"
  | "silo-ended"
  | "silo-locked"
  | "silo-alert"
  | "silo-ops"
  | "silo-payment-failed"
  | "silo-renewal"
  | "silo-cancelled";

export type EmailBlock =
  | { kind: "p"; text: string; when?: string }
  /** Several lines, kept as typed (a filmmaker's own note, or a short list). */
  | { kind: "text"; text: string; when?: string }
  | { kind: "quote"; text: string; when?: string }
  /** A code to copy, on its own line. */
  | { kind: "code"; text: string; when?: string }
  /** A line that is only a link; shown as a button, with the address printed below it. */
  | { kind: "link"; variable: string; when?: string; /** Overrides the email's button label. */ label?: string };

export interface LibraryEmail {
  /** Its number in the library. */
  number: number;
  title: string;
  /**
   * "pedro": Pedro writes to a filmmaker. "client": the filmmaker writes to their client,
   * "via CineSpace" under the filmmaker's name.
   */
  from: "pedro" | "client";
  stream: "transactional" | "marketing";
  subject: string;
  required: readonly string[];
  optional?: readonly string[];
  body: readonly EmailBlock[];
  /** Button label. The library has none, so these are ours: confirm with the client. */
  button?: string;
}

export const LIBRARY_EMAILS: Record<LibraryEmailId, LibraryEmail> = {
  /*
   * #1, sent when someone joins. The client's copy of 19 Dec 2026, except the two blocks with the
   * confirmation link, which are ours: invites only go to confirmed addresses. The plans, prices
   * and FOUNDER50 are typed in, so change them here when they change in Admin or in Stripe.
   */
  "waitlist-welcome": {
    number: 1,
    title: "Waitlist welcome",
    from: "pedro",
    stream: "transactional",
    subject: "You're on the CineSpace waitlist (your founder code is inside)",
    required: ["confirm_link"],
    body: [
      { kind: "p", text: "Hi," },
      { kind: "p", text: "Thanks for joining the CineSpace waitlist. You're in." },
      { kind: "p", text: "Please confirm your email so I can reach you on launch day. If you didn't sign up, ignore this email." },
      { kind: "link", variable: "confirm_link" },
      { kind: "p", text: "CineSpace launches on 1 January. It's where you deliver work to your clients through one clean, private link with your own branding. Your clients can comment on the exact frame and approve with one tap, and they don't need an account." },
      { kind: "p", text: "Here are the plans:" },
      { kind: "text", text: "Super 8: free, 10 GB\n16mm: $14 a month, 500 GB\n35mm: $35 a month, 1 TB (most popular)\n70mm: $72 a month, 3 TB" },
      { kind: "p", text: "Pay yearly and you save up to 17%." },
      { kind: "p", text: "Because you joined early, here's your founder code:" },
      { kind: "code", text: "FOUNDER50" },
      { kind: "p", text: "It gives you 50% off for life, so 35mm comes down to $17.50 a month. Only the first 30 people who subscribe get it, so use it on launch day to keep your spot." },
      { kind: "p", text: "I'll email you when CineSpace goes live. Until then, you can see what we're building at https://cinespace.pro" },
      { kind: "text", text: "Pedro\nCineSpace" },
    ],
    button: "Confirm your email",
  },

  /* Not in the library (number 0): the answer to "email me my place", for a confirmed address. */
  "waitlist-confirmation": {
    number: 0,
    title: "Waitlist place",
    from: "pedro",
    stream: "transactional",
    subject: "Your place on the CineSpace waitlist",
    required: ["first_name"],
    optional: ["position", "referral_link", "invited", "registered"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "You're on the CineSpace waitlist, at number {{position}}.", when: "position" },
      { kind: "p", text: "We're opening in small groups. When it's your turn, you get an invite at this address.", when: "position" },
      { kind: "p", text: "Want to move up? Share your link. You move up the queue each time someone joins with it:", when: "referral_link" },
      { kind: "link", variable: "referral_link", when: "referral_link" },
      { kind: "p", text: "Good news: you've already been invited. Look for our invite email in this inbox.", when: "invited" },
      { kind: "p", text: "You already have a CineSpace account with this address. Sign in to open it.", when: "registered" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Your referral link",
  },

  /* Not in the library (number 0): the library's launch email links to open sign-up. */
  "waitlist-invite": {
    number: 0,
    title: "Waitlist invite",
    from: "pedro",
    stream: "transactional",
    subject: "Your CineSpace invite",
    required: ["first_name", "invite_link", "invite_days"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "Your turn on the waitlist has come. Create your CineSpace account here:" },
      { kind: "link", variable: "invite_link" },
      { kind: "p", text: "The link is for this email address only. It works once, for {{invite_days}} days." },
      { kind: "p", text: "Pedro" },
    ],
    button: "Create your account",
  },

  /* Not in the library. */
  "waitlist-reminder": {
    number: 0,
    title: "Waitlist invite reminder",
    from: "pedro",
    stream: "marketing",
    subject: "Your CineSpace invite expires on {{expires_on}}",
    required: ["first_name", "invite_link", "expires_on"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "Your CineSpace invite is still open. It expires on {{expires_on}}." },
      { kind: "link", variable: "invite_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Create your account",
  },

  /*
   * #7 "Welcome to CineSpace", for an account the team made (Admin → Users → New client). Not in
   * the library: the person has no password yet, so the link sets one instead of opening the
   * dashboard, with the two lines around it.
   */
  "account-setup": {
    number: 7,
    title: "Welcome to CineSpace (account made by the team)",
    from: "pedro",
    stream: "transactional",
    subject: "Welcome to CineSpace",
    required: ["first_name", "setup_link", "link_days"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "Your account is ready. On the free Super 8 plan you have a full portfolio page, 10 GB of video storage, two client delivery links, and review, comments, and approvals.",
      },
      { kind: "p", text: "Choose a password to sign in:" },
      { kind: "link", variable: "setup_link" },
      {
        kind: "p",
        text: 'The link works once, for {{link_days}} days. After that, use "Forgot password" on the sign-in page with this email address.',
      },
      { kind: "p", text: "Three things to do first:" },
      { kind: "p", text: "1. Upload one film you're proud of." },
      { kind: "p", text: "2. Add your name, bio, and photo to your portfolio page." },
      { kind: "p", text: "3. Send your next client their delivery link." },
      { kind: "p", text: "If you get stuck, reply to this email. It comes to me." },
      { kind: "p", text: "Pedro" },
    ],
    button: "Choose your password",
  },

  "second-client-link": {
    number: 14,
    title: "Delivery link limit reached",
    from: "pedro",
    stream: "transactional",
    subject: "Need more client links?",
    required: ["first_name", "basic_price", "upgrade_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "The free Super 8 plan includes two client delivery links, and both are in use." },
      {
        kind: "p",
        text: "16mm gives you unlimited client links for {{basic_price}} a month. Each client gets their own page and version history.",
      },
      { kind: "link", variable: "upgrade_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "See the plans",
  },

  "cut-approved": {
    number: 27,
    title: "Client approved",
    from: "pedro",
    stream: "transactional",
    subject: "{{client_name}} approved {{project_name}}",
    required: ["first_name", "client_name", "version_number", "project_name", "approval_timestamp", "project_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "{{client_name}} approved version {{version_number}} of {{project_name}} on {{approval_timestamp}}.",
      },
      { kind: "p", text: "That version is now locked as the final. You'll find the approval record on the project page." },
      { kind: "link", variable: "project_link" },
    ],
    button: "Open the project",
  },

  "team-invite": {
    number: 29,
    title: "Team invite (Studio)",
    from: "pedro",
    stream: "transactional",
    subject: "{{inviter_name}} invited you to {{studio_name}} on CineSpace",
    required: ["inviter_name", "studio_name", "accept_invite_link"],
    body: [
      { kind: "p", text: "Hi," },
      {
        kind: "p",
        text: "{{inviter_name}} has invited you to join {{studio_name}} on CineSpace, where the team manages client projects, deliveries, and approvals.",
      },
      { kind: "link", variable: "accept_invite_link" },
      { kind: "p", text: "The invite works for 7 days. If you weren't expecting it, ignore this email." },
    ],
    button: "Accept the invite",
  },

  "client-review-link": {
    number: 30,
    title: "Your video is ready to review",
    from: "client",
    stream: "transactional",
    subject: "{{project_name}} is ready for you to review",
    required: ["client_name", "project_name", "delivery_link", "filmmaker_name"],
    optional: ["custom_message", "passcode_required"],
    body: [
      { kind: "p", text: "Hi {{client_name}}," },
      {
        kind: "p",
        text: "{{project_name}} is ready. You can watch it here on any device, with no account or download needed:",
      },
      { kind: "link", variable: "delivery_link" },
      // Not in the library: the filmmaker's own note, and the passcode notice (never the passcode itself).
      { kind: "text", text: "{{custom_message}}", when: "custom_message" },
      {
        kind: "p",
        text: "This page needs a passcode. {{filmmaker_name}} will share it with you separately.",
        when: "passcode_required",
      },
      { kind: "p", text: "Leave comments on the page if you'd like changes, or tap Approve when you're happy with it." },
      { kind: "p", text: "{{filmmaker_name}}" },
    ],
    button: "Watch and review",
  },

  "client-new-version": {
    number: 31,
    title: "New version uploaded",
    from: "client",
    stream: "transactional",
    subject: "Version {{version_number}} of {{project_name}} is ready",
    required: ["client_name", "version_number", "project_name", "delivery_link", "filmmaker_name"],
    optional: ["filmmaker_note"],
    body: [
      { kind: "p", text: "Hi {{client_name}}," },
      { kind: "p", text: "I've uploaded version {{version_number}} of {{project_name}} with your changes." },
      { kind: "text", text: "{{filmmaker_note}}", when: "filmmaker_note" },
      { kind: "p", text: "It's on the same link as before:" },
      { kind: "link", variable: "delivery_link" },
      { kind: "p", text: "{{filmmaker_name}}" },
    ],
    button: "Watch and review",
  },

  "client-reply": {
    number: 32,
    title: "Reply to your comment",
    from: "client",
    stream: "transactional",
    subject: "{{filmmaker_name}} replied to your comment",
    required: ["client_name", "filmmaker_name", "project_name", "reply_preview", "delivery_link"],
    body: [
      { kind: "p", text: "Hi {{client_name}}," },
      { kind: "p", text: "{{filmmaker_name}} replied to your comment on {{project_name}}:" },
      { kind: "quote", text: "{{reply_preview}}" },
      { kind: "link", variable: "delivery_link" },
    ],
    button: "Open the delivery",
  },

  "client-approval": {
    number: 33,
    title: "Approval confirmation",
    from: "client",
    stream: "transactional",
    subject: "You approved {{project_name}}",
    required: ["client_name", "version_number", "project_name", "approval_timestamp", "filmmaker_name", "delivery_link"],
    body: [
      { kind: "p", text: "Hi {{client_name}}," },
      {
        kind: "p",
        text: "This confirms you approved version {{version_number}} of {{project_name}} on {{approval_timestamp}}.",
      },
      { kind: "p", text: "{{filmmaker_name}} has been notified. You can still watch the approved version here:" },
      { kind: "link", variable: "delivery_link" },
    ],
    button: "Watch the approved version",
  },

  "client-comment": {
    number: 26,
    title: "Client left a comment",
    from: "pedro",
    stream: "transactional",
    subject: "{{client_name}} commented on {{project_name}}",
    required: [
      "first_name",
      "client_name",
      "comment_count",
      "project_name",
      "version_number",
      "comment_preview",
      "project_link",
    ],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "{{client_name}} left {{comment_count}} comment(s) on {{project_name}}, version {{version_number}}:",
      },
      { kind: "quote", text: "{{comment_preview}}" },
      { kind: "link", variable: "project_link" },
    ],
    button: "Open the project",
  },
  "yearly-renewal": {
    number: 20,
    title: "Yearly renewal reminder",
    from: "pedro",
    stream: "transactional",
    subject: "Your CineSpace plan renews on {{renewal_date}}",
    required: ["first_name", "plan_name", "renewal_date", "amount", "billing_link"],
    optional: ["card_last4", "no_card"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "Your yearly {{plan_name}} plan renews on {{renewal_date}} for {{amount}}, charged to the card ending {{card_last4}}.",
        when: "card_last4",
      },
      // Not in the library: when Stripe doesn't say which card.
      { kind: "p", text: "Your yearly {{plan_name}} plan renews on {{renewal_date}} for {{amount}}.", when: "no_card" },
      { kind: "p", text: "You don't need to do anything. To change your plan or card, go to Settings." },
      { kind: "link", variable: "billing_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open billing",
  },
  "payment-failed": {
    number: 21,
    title: "Payment failed",
    from: "pedro",
    stream: "transactional",
    subject: "We couldn't process your payment",
    required: ["first_name", "plan_name", "amount", "billing_link"],
    optional: ["retry_date", "no_retry"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "Your payment of {{amount}} for CineSpace {{plan_name}} didn't go through. This usually means an expired card or a bank block.",
      },
      {
        kind: "p",
        text: "Your account is working as normal for now. We'll try the card again on {{retry_date}}, or you can update it here:",
        when: "retry_date",
      },
      { kind: "p", text: "Your account is working as normal for now. You can update your card here:", when: "no_retry" },
      { kind: "link", variable: "billing_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Update your card",
  },
  "payment-failed-final": {
    number: 22,
    title: "Payment failed: final notice",
    from: "pedro",
    stream: "transactional",
    subject: "Your plan moves to Super 8 (free) on {{downgrade_date}}",
    required: ["first_name", "downgrade_date", "billing_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "We still haven't been able to charge your card. Unless it's updated, your account moves to the free Super 8 plan on {{downgrade_date}}.",
      },
      {
        kind: "p",
        text: "Your existing client links will stay live, but new uploads and new links will be paused while you're over the Super 8 limits.",
      },
      { kind: "link", variable: "billing_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Update your card",
  },
  "plan-changed": {
    number: 23,
    title: "Plan changed",
    from: "pedro",
    stream: "transactional",
    subject: "Your plan is now {{new_plan_name}}",
    required: ["first_name", "old_plan_name", "new_plan_name", "price", "billing_period", "plan_storage", "effective_date", "billing_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "You've moved from {{old_plan_name}} to {{new_plan_name}}." },
      { kind: "p", text: "New price: {{price}} per {{billing_period}}" },
      { kind: "p", text: "Storage: {{plan_storage}}" },
      { kind: "p", text: "Takes effect: {{effective_date}}" },
      { kind: "link", variable: "billing_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open billing",
  },
  "plan-cancelled": {
    number: 24,
    title: "Back on the free Super 8 plan",
    from: "pedro",
    stream: "transactional",
    subject: "Your CineSpace subscription is cancelled",
    required: ["first_name", "plan_name", "access_end_date"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      {
        kind: "p",
        text: "Your {{plan_name}} plan is cancelled. You keep full access until {{access_end_date}}, then your account moves to the free Super 8 plan.",
      },
      { kind: "p", text: "What happens on Super 8:" },
      { kind: "p", text: "Your portfolio page stays live." },
      { kind: "p", text: "Client links you've already sent keep working." },
      { kind: "p", text: "New uploads and new links are paused until you're under 10 GB and two links." },
      { kind: "p", text: "Nothing is deleted. You can resubscribe at any time from Settings." },
      { kind: "p", text: "If you have a minute, reply and tell me why you left. It helps." },
      { kind: "p", text: "Pedro" },
    ],
  },
  // Not in the library: the wording is ours. Confirm it with the client.
  "seats-over": {
    number: 0,
    title: "More members than seats",
    from: "pedro",
    stream: "transactional",
    subject: "Your plan has fewer seats than your team",
    required: ["first_name", "studio_name", "seats", "members", "deadline", "members_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{studio_name}} has {{members}} members, and its plan has seats for {{seats}}." },
      {
        kind: "p",
        text: "Choose who stays, or upgrade, before {{deadline}}. After that, the newest members can still look but not make changes. Nobody is removed.",
      },
      { kind: "link", variable: "members_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open your team",
  },
  // The Silo. Not in the library: the wording is ours. Confirm it with the client.
  "silo-archived": {
    number: 0,
    title: "Project archived",
    from: "pedro",
    stream: "transactional",
    subject: "{{project_title}} is in The Silo",
    required: ["first_name", "project_title", "project_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{project_title}} is archived. Its space is free again, and its client link is closed until you bring it back." },
      { kind: "link", variable: "project_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
  "silo-ready": {
    number: 0,
    title: "Project restored",
    from: "pedro",
    stream: "transactional",
    subject: "{{project_title}} is back",
    required: ["first_name", "project_title", "project_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{project_title}} is back in your workspace, with its client link. Videos can take a few minutes before they play." },
      { kind: "link", variable: "project_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open the project",
  },
  "silo-failed": {
    number: 0,
    title: "Silo problem",
    from: "pedro",
    stream: "transactional",
    subject: "{{project_title}}: something went wrong",
    required: ["first_name", "project_title", "reason", "project_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{reason}}" },
      { kind: "p", text: "Try again, or reply to this email and we will look at it." },
      { kind: "link", variable: "project_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open the project",
  },
  "silo-ops": {
    number: 0,
    title: "The Silo needs a look",
    from: "pedro",
    stream: "transactional",
    subject: "The Silo: {{problem}}",
    required: ["first_name", "problem", "details"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{problem}}." },
      { kind: "text", text: "{{details}}" },
      { kind: "p", text: "It is listed under Admin, Plans and subscriptions. What to do is in docs/silo-operations.md." },
    ],
  },
  "silo-payment-failed": {
    number: 0,
    title: "Silo payment failed",
    from: "pedro",
    stream: "transactional",
    subject: "We couldn't process your Silo payment",
    required: ["first_name", "silo_tb", "silo_link"],
    optional: ["retry_date"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "The payment for your {{silo_tb}} TB of Silo storage didn't go through. This usually means an expired card or a bank block." },
      { kind: "p", text: "We'll try the card again on {{retry_date}}.", when: "retry_date" },
      { kind: "p", text: "Your archived projects are safe. You can update your card, or cancel, from here:" },
      { kind: "link", variable: "silo_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
  "silo-renewal": {
    number: 0,
    title: "Silo renewal reminder",
    from: "pedro",
    stream: "transactional",
    subject: "Your Silo storage renews on {{renewal_date}}",
    required: ["first_name", "silo_tb", "renewal_date", "amount", "silo_link"],
    optional: ["card_last4"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "Your {{silo_tb}} TB of Silo storage renews on {{renewal_date}} for {{amount}} a year, less any credit you have." },
      { kind: "p", text: "It's charged to the card ending {{card_last4}}.", when: "card_last4" },
      { kind: "p", text: "You don't need to do anything. To have less or to cancel, open The Silo before that date." },
      { kind: "link", variable: "silo_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
  "silo-cancelled": {
    number: 0,
    title: "Silo storage cancelled",
    from: "pedro",
    stream: "transactional",
    subject: "Your Silo storage ends on {{end_date}}",
    required: ["first_name", "end_date", "lock_date", "silo_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "Your Silo storage is cancelled. You keep it until {{end_date}}, and nothing more is charged." },
      { kind: "p", text: "Projects still in The Silo can be restored until {{lock_date}}. After that they are locked until you renew. Nothing is deleted." },
      { kind: "p", text: "Changed your mind? You can keep your storage from The Silo page." },
      { kind: "link", variable: "silo_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
  "silo-ended": {
    number: 0,
    title: "Silo storage ended",
    from: "pedro",
    stream: "transactional",
    subject: "Your Silo storage has ended",
    required: ["first_name", "silo_size", "end_date", "silo_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "Your Silo storage has ended, and {{silo_size}} of your projects are still in it. You can restore them until {{end_date}}, or renew to keep them there." },
      { kind: "p", text: "After that date they are locked until you renew." },
      { kind: "link", variable: "silo_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
  // To our own inbox, not to a customer.
  "silo-alert": {
    number: 0,
    title: "A Silo job needs a look",
    from: "pedro",
    stream: "transactional",
    subject: "Silo: {{job_kind}} of {{project_title}} ({{studio_name}}) needs a look",
    required: ["first_name", "studio_name", "project_title", "job_kind", "problem", "details"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "The {{job_kind}} of {{project_title}}, of {{studio_name}}: {{problem}}." },
      { kind: "p", text: "Details: {{details}}" },
      { kind: "p", text: "It is listed under Admin, Plans and subscriptions. The customer's files are kept." },
    ],
  },
  "silo-locked": {
    number: 0,
    title: "Silo locked",
    from: "pedro",
    stream: "transactional",
    subject: "Your archived projects are locked",
    required: ["first_name", "silo_size", "silo_link"],
    body: [
      { kind: "p", text: "Hi {{first_name}}," },
      { kind: "p", text: "{{silo_size}} of your projects are in The Silo, and they are locked now. Renew your Silo storage to open them again." },
      { kind: "link", variable: "silo_link" },
      { kind: "p", text: "Pedro" },
    ],
    button: "Open The Silo",
  },
};

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Every placeholder the email uses, in its subject and body (for tests and checks). */
export function placeholdersOf(email: LibraryEmail): string[] {
  const names = new Set<string>();
  const scan = (text: string) => {
    for (const match of text.matchAll(PLACEHOLDER)) names.add(match[1]);
  };
  scan(email.subject);
  for (const block of email.body) {
    if (block.kind !== "link") scan(block.text);
    if (block.kind === "link") names.add(block.variable);
    if (block.when) names.add(block.when);
  }
  return [...names];
}
