"use client";

import React from "react";
import Link from "next/link";
import { BrandLogo } from "@/components/ui/brand-logo";

export function FooterSection() {
  return (
    <footer className="w-full border-t border-white/[0.08] bg-[#0B0D12] pt-10 pb-8 md:pt-14 md:pb-12 text-left">
      <div className="mx-auto w-full max-w-[78rem] px-4 sm:px-6 lg:px-8 space-y-8 md:space-y-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 md:gap-12">
          <div className="lg:col-span-5 space-y-4">
            <BrandLogo href="/" size="lg" />
            <p className="text-sm text-slate-400 max-w-sm leading-relaxed">
              The home for filmmakers who take delivery seriously. CineSpace turns your portfolio, client review, and final handoff into one branded link — no scattered folders, no WeTransfer clutter.
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-8">
            <div className="space-y-3.5">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Product
              </h4>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <Link href="/#review" className="hover:text-white transition-colors">
                    Cut Review
                  </Link>
                </li>
                <li>
                  <Link href="/#workflows" className="hover:text-white transition-colors">
                    Workflows
                  </Link>
                </li>
                <li>
                  <Link href="/#silo" className="hover:text-white transition-colors">
                    The Silo
                  </Link>
                </li>
                <li>
                  <Link href="/#pricing" className="hover:text-white transition-colors">
                    Pricing
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-3.5">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Company
              </h4>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <Link href="/#partnership" className="hover:text-white transition-colors">
                    Partners
                  </Link>
                </li>
                <li>
                  <Link href="/blog" className="hover:text-white transition-colors">
                    Blog
                  </Link>
                </li>
                <li>
                  <Link href="/contact" className="hover:text-white transition-colors">
                    Contact
                  </Link>
                </li>
                <li>
                  <Link href="/#faq" className="hover:text-white transition-colors">
                    FAQ
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-3.5 max-sm:col-span-2">
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Legal
              </h4>
              <ul className="space-y-2.5 text-sm text-slate-400 max-sm:flex max-sm:flex-wrap max-sm:gap-x-6 max-sm:gap-y-3 max-sm:space-y-0">
                <li>
                  <Link href="/privacy" className="hover:text-white transition-colors">
                    Privacy
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="hover:text-white transition-colors">
                    Terms
                  </Link>
                </li>
                <li>
                  <Link href="/cookies" className="hover:text-white transition-colors">
                    Cookies
                  </Link>
                </li>
                <li>
                  <Link href="/refunds" className="hover:text-white transition-colors">
                    Refunds
                  </Link>
                </li>
                <li>
                  <Link href="/copyright" className="hover:text-white transition-colors">
                    Copyright
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-between border-t border-white/[0.08] pt-8 text-xs text-slate-500 gap-4">
          <p>© {new Date().getFullYear()} CineSpace. Made for filmmakers.</p>
          <p className="font-mono text-[11px] text-slate-600">
            24FPS REVIEW · PRORES MASTERS · ZERO CLIENT LOGINS
          </p>
        </div>
      </div>
    </footer>
  );
}
