"use client";

import { useRef } from "react";
import Link from "next/link";
import {
  Lock,
  Play,
  Check,
  ArrowRight,
  Users,
  Film,
  LayoutGrid,
  Link2,
  Archive,
  Palette,
  MessageCircle,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { WaitlistForm } from "./WaitlistForm";
import { getWaitlistImageUrl } from "@/lib/assets";
import {
  motion,
  FadeIn,
  StaggerContainer,
  StaggerItem,
  ScrollReveal,
  AnimatedCounter,
} from "@/components/ui/motion";
import "./waitlist.css";

interface WaitlistScreenProps {
  initialReferralCode?: string;
  /** How many joined, or null to show no number. */
  count: number | null;
  joinsOpen: boolean;
}

export function WaitlistScreen({ initialReferralCode = "", count, joinsOpen }: WaitlistScreenProps) {
  const emailInputRef = useRef<HTMLInputElement>(null);

  const scrollToForm = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    emailInputRef.current?.focus();
  };

  return (
    <div className="cs-wait">
      {/* flame-tinted ambient background */}
      <div className="wl-bg" aria-hidden="true">
        <div className="wl-bg-glow" />
        <div className="wl-bg-glow g2" />
      </div>

      <div className="wl-shell">
        {/* Top Header */}
        <motion.header
          className="wl-top"
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        >
          <a
            href="#top"
            className="wl-logo-link"
            aria-label="CineSpace"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <img className="wl-logo-img" src="/images/logo.svg" alt="CineSpace" />
          </a>
          <div className="wl-top-actions">
            <span className="wl-badge">
              <Lock size={12} /> Private beta
            </span>
          </div>
        </motion.header>

        {/* Hero Section */}
        <main className="wl-main">
          <div className="wl-hero-split">
            {/* Hero Left Column */}
            <div className="wl-hero-left">
              <FadeIn delay={0.08} distance={14}>
                <div className="wl-eyebrow">
                  Coming soon · Built for filmmakers everywhere
                </div>
              </FadeIn>
              <FadeIn delay={0.16} distance={20}>
                <h1 className="wl-h1">
                  Deliver films
                  <br />
                  <span className="wl-h1-accent">like a studio.</span>
                </h1>
              </FadeIn>
              <FadeIn delay={0.24} distance={20}>
                <p className="wl-sub">
                  Your portfolio, client feedback, and delivery — in one place.
                  CineSpace is opening in private beta. Join the waitlist and get
                  early access and a say in what we build.
                </p>
              </FadeIn>
            </div>

            {/* Hero Right Column: Card */}
            <motion.div
              className="wl-hero-right"
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.65, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              <div className="wl-card">
                <WaitlistForm
                  referralCode={initialReferralCode}
                  joinsOpen={joinsOpen}
                  emailRef={emailInputRef}
                  footer={
                    count !== null && (
                      <div className="wl-count">
                        <Users size={14} /> <AnimatedCounter to={count} duration={1.6} /> people have joined
                      </div>
                    )
                  }
                />
              </div>
            </motion.div>
          </div>

          {/* Demo Button Wrap */}
          <FadeIn delay={0.3} className="wl-demo-wrap">
            <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
              <Link
                href="/demo"
                className="wl-demo-big inline-flex items-center justify-center gap-2"
              >
                <Play size={17} /> See a live client demo — no signup needed
              </Link>
            </motion.div>
          </FadeIn>

          {/* Perks Row */}
          <StaggerContainer className="wl-perks" staggerDelay={0.1} initialDelay={0.35}>
            <StaggerItem className="wl-perk">
              <Film size={16} />
              <div>
                <b>Early access</b>
                <span>Be first in when we open the doors.</span>
              </div>
            </StaggerItem>
            <StaggerItem className="wl-perk">
              <Check size={16} />
              <div>
                <b>Shape the product</b>
                <span>Tell us what to build next.</span>
              </div>
            </StaggerItem>
          </StaggerContainer>
        </main>
        {/* ===== video here ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">Product walkthrough</div>
            <h2 className="wl-h2">Watch CineSpace in action.</h2>
            <p className="wl-sec-sub">
              Experience the fast, studio-grade delivery workflow built specifically for filmmakers and creative agencies.
            </p>
          </div>

          <div className="wl-video-wrap">
            <motion.div
              className="wl-video"
              whileHover={{ scale: 1.01 }}
              transition={{ duration: 0.3 }}
            >
              <iframe
                src="https://iframe.videodelivery.net/bcb96cb5bbb50ee8093256f33146f473?preload=true&poster=https%3A%2F%2Fvideodelivery.net%2Fbcb96cb5bbb50ee8093256f33146f473%2Fthumbnails%2Fthumbnail.jpg%3Ftime%3D1s%26height%3D720"
                allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"
                allowFullScreen
                title="CineSpace Preview Video"
              />
            </motion.div>
          </div>
        </ScrollReveal>

        {/* ===== Full tutorial (Cloudflare Stream, ~10 min) ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">Full tutorial</div>
            <h2 className="wl-h2">Take the full tour.</h2>
            <p className="wl-sec-sub">
              A 10-minute walkthrough of the platform and its features, step by step.
            </p>
          </div>

          <div className="wl-video-wrap">
            <div className="wl-video">
              {/* preload=metadata + lazy: the 10-minute video only loads once someone scrolls to it */}
              <iframe
                src="https://iframe.videodelivery.net/f81c44374dbce2a7417d23d38534906c?preload=metadata&poster=https%3A%2F%2Fvideodelivery.net%2Ff81c44374dbce2a7417d23d38534906c%2Fthumbnails%2Fthumbnail.jpg%3Ftime%3D5s%26height%3D720"
                loading="lazy"
                allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"
                allowFullScreen
                title="CineSpace full tutorial"
              />
            </div>
          </div>
        </ScrollReveal>

        {/* ===== Feature Showcase (Image Mockups) ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">A look inside</div>
            <h2 className="wl-h2">See how it actually looks.</h2>
            <p className="wl-sec-sub">
              A preview of the CineSpace experience — the real delivery pages
              your clients will open.
            </p>
          </div>

          <div className="wl-shots">
            {/* Row 1: Premium delivery links */}
            <FadeIn direction="up" distance={20} className="wl-row">
              <div className="wl-row-txt">
                <b>Premium delivery links</b>
                <span>
                  Send clients one branded link — share, manage, and deliver
                  every cut and still inside a single cinematic page. No
                  scattered folders, no WeTransfer clutter.
                </span>
              </div>
              <motion.div className="wl-row-img" whileHover={{ scale: 1.02 }} transition={{ duration: 0.25 }}>
                <img
                  src={getWaitlistImageUrl("links.webp")}
                  alt="Premium delivery links"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/images/waitlist/links.webp";
                  }}
                />
              </motion.div>
            </FadeIn>

            {/* Row 2: Feedback & approvals */}
            <FadeIn direction="up" distance={20} className="wl-row">
              <motion.div className="wl-row-img" whileHover={{ scale: 1.02 }} transition={{ duration: 0.25 }}>
                <img
                  src={getWaitlistImageUrl("feedback.webp")}
                  alt="Client timestamped feedback and approvals"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/images/waitlist/feedback.webp";
                  }}
                />
              </motion.div>
              <div className="wl-row-txt">
                <b>Feedback &amp; approvals</b>
                <span>
                  Clients leave time-stamped comments pinned to the exact frame,
                  and approve each asset — per cut or the whole project. Every
                  sign-off tracked and locked.
                </span>
              </div>
            </FadeIn>

            {/* Row 3: Add your brand */}
            <FadeIn direction="up" distance={20} className="wl-row">
              <div className="wl-row-txt">
                <b>Add your brand</b>
                <span>
                  Your logo, your accent colour, your name on every page.
                  Clients experience your studio — not our software.
                </span>
              </div>
              <motion.div className="wl-row-img" whileHover={{ scale: 1.02 }} transition={{ duration: 0.25 }}>
                <img
                  src={getWaitlistImageUrl("brand.webp")}
                  alt="Add your brand"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/images/waitlist/brand.webp";
                  }}
                />
              </motion.div>
            </FadeIn>

            {/* Row 4: Customize portfolio & deliveries */}
            <FadeIn direction="up" distance={20} className="wl-row">
              <motion.div className="wl-row-img" whileHover={{ scale: 1.02 }} transition={{ duration: 0.25 }}>
                <img
                  src={getWaitlistImageUrl("control.webp")}
                  alt="Customize portfolio and deliveries"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = "/images/waitlist/control.webp";
                  }}
                />
              </motion.div>
              <div className="wl-row-txt">
                <b>Customize portfolio &amp; deliveries</b>
                <span>
                  Control card size, layout, and aspect ratio — including a
                  Pinterest-style mixed view. Shape both your portfolio and
                  every delivery page exactly the way you want.
                </span>
              </div>
            </FadeIn>
          </div>
        </ScrollReveal>

        {/* ===== What You Get: The Four Surfaces ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">Everything in one place</div>
            <h2 className="wl-h2">
              One link. From first pitch to final delivery.
            </h2>
            <p className="wl-sec-sub">
              CineSpace replaces the mess of WeTransfer links, PDFs, and
              scattered folders with a single branded home for your work.
            </p>
          </div>

          <div className="wl-surfaces">
            <motion.div className="wl-surface" whileHover={{ y: -4, borderColor: "rgba(245, 85, 29, 0.4)" }} transition={{ duration: 0.2 }}>
              <div className="wl-si">
                <LayoutGrid size={20} />
              </div>
              <h3>Your public page</h3>
              <p>
                A cinematic portfolio that sells. Full-screen showreel, your
                latest work, your story — all on one link you can send to any
                lead in a tap.
              </p>
            </motion.div>

            <motion.div className="wl-surface" whileHover={{ y: -4, borderColor: "rgba(245, 85, 29, 0.4)" }} transition={{ duration: 0.2 }}>
              <div className="wl-si">
                <Link2 size={20} />
              </div>
              <h3>Client delivery pages</h3>
              <p>
                Send clients a private, password-protected page to review each
                cut, leave time-stamped comments, approve versions, and download
                the finished files.
              </p>
              <Link
                href="/demo"
                className="wl-surface-demo inline-flex items-center gap-1.5"
              >
                <Play size={13} /> Try the live demo
              </Link>
            </motion.div>

            <motion.div className="wl-surface" whileHover={{ y: -4, borderColor: "rgba(245, 85, 29, 0.4)" }} transition={{ duration: 0.2 }}>
              <div className="wl-si">
                <Play size={20} />
              </div>
              <h3>Your dashboard</h3>
              <p>
                Manage projects, deliveries, storage, and branding from one
                clean workspace. Upload a cut, share a link, track approvals —
                without the chaos.
              </p>
            </motion.div>

            <motion.div className="wl-surface" whileHover={{ y: -4, borderColor: "rgba(245, 85, 29, 0.4)" }} transition={{ duration: 0.2 }}>
              <div className="wl-si">
                <Archive size={20} />
              </div>
              <h3>The Silo — secure archive</h3>
              <p>
                Move delivered projects to secure cold storage to free up your
                active space. Nothing lost, nothing expiring — restore any
                project in 12–48h. Coming soon.
              </p>
            </motion.div>
          </div>
        </ScrollReveal>

        {/* ===== Capabilities ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">Built for the way you work</div>
            <h2 className="wl-h2">
              Studio-grade delivery, without the studio.
            </h2>
          </div>

          <StaggerContainer className="wl-caps" staggerDelay={0.07}>
            <StaggerItem className="wl-cap">
              <Palette size={18} />
              <div>
                <b>Your branding</b>
                <span>
                  Custom accent colours, your logo, and your name across every
                  page. Your brand, not ours.
                </span>
              </div>
            </StaggerItem>

            <StaggerItem className="wl-cap">
              <MessageCircle size={18} />
              <div>
                <b>Review &amp; approve</b>
                <span>
                  Clients comment on exact moments and approve each version —
                  every approval is timestamped and locks that cut.
                </span>
              </div>
            </StaggerItem>

            <StaggerItem className="wl-cap">
              <Lock size={18} />
              <div>
                <b>Private &amp; secure</b>
                <span>
                  Password-protect any delivery link, control downloads, and set
                  links to expire when you choose.
                </span>
              </div>
            </StaggerItem>

            <StaggerItem className="wl-cap">
              <Download size={18} />
              <div>
                <b>Instant handoff</b>
                <span>
                  Clients open your link and download finished files instantly —
                  no logins, no apps, no friction.
                </span>
              </div>
            </StaggerItem>

            <StaggerItem className="wl-cap">
              <Film size={18} />
              <div>
                <b>Watermark &amp; protect</b>
                <span>
                  Preview cuts with watermarks until they&apos;re approved and paid —
                  then release the clean files.
                </span>
              </div>
            </StaggerItem>

            <StaggerItem className="wl-cap">
              <Users size={18} />
              <div>
                <b>Made for everyone</b>
                <span>
                  Arabic + English delivery pages and WhatsApp-first sharing,
                  built for how clients everywhere actually work.
                </span>
              </div>
            </StaggerItem>
          </StaggerContainer>
        </ScrollReveal>

        {/* ===== Plans Teaser ===== */}
        <ScrollReveal className="wl-sec">
          <div className="wl-sec-head">
            <div className="wl-eyebrow">Plans</div>
            <h2 className="wl-h2">Start free. Grow when you&apos;re ready.</h2>
            <p className="wl-sec-sub">
              From a free portfolio to a full studio setup.
            </p>
          </div>

          <div className="wl-plannames">
            <motion.span className="wl-planpill" whileHover={{ scale: 1.05 }} transition={{ duration: 0.15 }}>Super 8</motion.span>
            <motion.span className="wl-planpill" whileHover={{ scale: 1.05 }} transition={{ duration: 0.15 }}>16mm</motion.span>
            <motion.span className="wl-planpill pop" whileHover={{ scale: 1.06 }} transition={{ duration: 0.15 }}>35mm</motion.span>
            <motion.span className="wl-planpill" whileHover={{ scale: 1.05 }} transition={{ duration: 0.15 }}>70mm</motion.span>
          </div>
        </ScrollReveal>

        {/* ===== Bottom CTA ===== */}
        <ScrollReveal className="wl-endcta">
          <h2 className="wl-h2">Be first in.</h2>
          <p className="wl-sec-sub">
            {count !== null
              ? `Join ${count.toLocaleString("en-US")} people already on the list.`
              : "We're opening in small groups."}
          </p>
          <Button
            className="wl-cta h-auto"
            style={{ maxWidth: 320, margin: "0 auto" }}
            onClick={scrollToForm}
          >
            Join the waitlist <ArrowRight size={17} />
          </Button>
        </ScrollReveal>

        {/* Footer */}
        <footer className="wl-foot">
          © CineSpace — Films, delivered.
        </footer>
      </div>
    </div>
  );
}
