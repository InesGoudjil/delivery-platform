"use client";

import React from "react";
import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-logo";

const InstagramIcon = () => (
  <svg className="size-4 fill-current" viewBox="0 0 24 24">
    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
  </svg>
);

const TikTokIcon = () => (
  <svg className="size-4 fill-current" viewBox="0 0 24 24">
    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 1 1-5.2-1.74 2.89 2.89 0 0 1 2.31-2.83V7.58a6.34 6.34 0 0 0-5.75 6.3 6.33 6.33 0 1 0 11.39-3.9 8.27 8.27 0 0 0 4.47 1.34v-4.3a4.85 4.85 0 0 1-3.72-2.33Z" />
  </svg>
);

const FacebookIcon = () => (
  <svg className="size-4 fill-current" viewBox="0 0 24 24">
    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
  </svg>
);

const XIcon = () => (
  <svg className="size-4 fill-current" viewBox="0 0 24 24">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

const YoutubeIcon = () => (
  <svg className="size-4 fill-current" viewBox="0 0 24 24">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
  </svg>
);

/** An account without an address isn't shown. */
const SOCIALS = [
  { label: "Instagram", icon: InstagramIcon, href: "" },
  { label: "TikTok", icon: TikTokIcon, href: "" },
  { label: "Facebook", icon: FacebookIcon, href: "" },
  { label: "X", icon: XIcon, href: "" },
  { label: "YouTube", icon: YoutubeIcon, href: "" },
].filter((social) => social.href);

export function FooterSection() {
  return (
    <footer className="w-full border-t border-white/10 bg-[#070709] pt-16 pb-12 text-left">
      <div className="mx-auto w-full max-w-[84rem] px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
          {/* Left Column: Logo, Description & Social Icons */}
          <div className="lg:col-span-6 space-y-6">
            <BrandLogo href="/" size="lg" />

            <p className="text-sm text-[#aeaeb4] max-w-md leading-relaxed">
              The home for filmmakers who take delivery seriously. CineSpace turns your portfolio, client review, and final handoff into one branded link — no scattered folders, no WeTransfer clutter.
            </p>

            {/* Social Buttons Grid */}
            {SOCIALS.length > 0 && (
              <div className="flex items-center gap-3 pt-2">
                {SOCIALS.map(({ label, icon: IconComponent, href }) => (
                  <a
                    key={label}
                    href={href}
                    aria-label={label}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex size-11 items-center justify-center rounded-xl bg-[#17171d] text-[#aeaeb4] border border-white/10 hover:border-white/30 hover:text-white hover:bg-[#202028] transition-all"
                  >
                    <IconComponent />
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Right Columns: Product & Company Links */}
          <div className="lg:col-span-6 grid grid-cols-2 gap-8">
            {/* Product Column */}
            <div className="space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-widest text-white">
                PRODUCT
              </h4>
              <ul className="space-y-3 text-sm text-[#aeaeb4]">
                <li>
                  <Link href="/#features" className="hover:text-white transition-colors">
                    Features
                  </Link>
                </li>
                <li>
                  <Link href="/#pricing" className="hover:text-white transition-colors">
                    Pricing
                  </Link>
                </li>
                <li>
                  <Link href="/waitlist" className="hover:text-white transition-colors">
                    Waitlist
                  </Link>
                </li>
              </ul>
            </div>

            {/* Company Column */}
            <div className="space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-widest text-white">
                COMPANY
              </h4>
              <ul className="space-y-3 text-sm text-[#aeaeb4]">
                <li>
                  <Link href="/#partnership" className="hover:text-white transition-colors">
                    Partnerships
                  </Link>
                </li>
                <li>
                  <Link href="/contact" className="hover:text-white transition-colors">
                    Contact
                  </Link>
                </li>
                <li>
                  <Link href="/blog" className="hover:text-white transition-colors">
                    Blog
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom Sub-bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between border-t border-white/10 pt-8 text-xs text-[#71717a] gap-4">
          <p>© 2026 CineSpace. Made for filmmakers.</p>
          <div className="flex items-center gap-6">
            <Link href="/copyright" className="hover:text-[#aeaeb4] transition-colors">
              Copyright
            </Link>
            <Link href="/privacy" className="hover:text-[#aeaeb4] transition-colors">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-[#aeaeb4] transition-colors">
              Terms
            </Link>
            <Link href="/cookies" className="hover:text-[#aeaeb4] transition-colors">
              Cookies
            </Link>
            <Link href="/refunds" className="hover:text-[#aeaeb4] transition-colors">
              Refunds
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
