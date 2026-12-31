"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Menu, X, ArrowRight } from "lucide-react";
import { UserNavMenu, type UserNavMenuProps } from "@/components/landing/UserNavMenu";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Button } from "@/components/ui/button";

interface HeaderSectionProps {
  user?: UserNavMenuProps["user"] | null;
  workspace?: UserNavMenuProps["workspace"] | null;
  /** The demo room (/demo) while it's on: adds a Demo link to the menu. */
  demoHref?: string;
  /** Set in waitlist mode: replaces "Log in" and "Start for free" with one "Join the waitlist" button. */
  waitlistHref?: string;
}

const NAV_ITEMS = [
  { id: "review", label: "Features", href: "/#review" },
  { id: "workflows", label: "Workflows", href: "/#workflows" },
  { id: "silo", label: "The Silo", href: "/#silo" },
  { id: "pricing", label: "Pricing", href: "/#pricing" },
  { id: "partnership", label: "Partnership", href: "/#partnership" },
];

export function HeaderSection({
  user,
  workspace,
  demoHref,
  waitlistHref,
}: HeaderSectionProps) {
  const [scrolled, setScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string>("");

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);

      const sections = ["review", "workflows", "silo", "pricing", "partnership", "faq"];
      const scrollPos = window.scrollY + 140;

      for (const sectionId of sections) {
        const el = document.getElementById(sectionId);
        if (el) {
          const top = el.offsetTop;
          const height = el.offsetHeight;
          if (scrollPos >= top && scrollPos < top + height) {
            setActiveSection(sectionId);
            return;
          }
        }
      }
      if (window.scrollY < 300) {
        setActiveSection("");
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMobileMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isMobileMenuOpen]);

  const handleAnchorClick = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    if (typeof window !== "undefined") {
      if (window.location.pathname === "/") {
        e.preventDefault();
        const element = document.getElementById(targetId);
        if (element) {
          element.scrollIntoView({ behavior: "smooth" });
          window.history.pushState(null, "", `/#${targetId}`);
        }
      }
      setIsMobileMenuOpen(false);
    }
  };

  const handleLogoClick = (e: React.MouseEvent) => {
    if (typeof window !== "undefined" && window.location.pathname === "/") {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
      setIsMobileMenuOpen(false);
    }
  };

  return (
    <header className="sticky top-0 z-50 w-full px-4 sm:px-6 lg:px-8 pt-3.5">
      <div
        className={`mx-auto w-full max-w-[78rem] rounded-full px-4 max-md:pr-2 sm:px-5 py-2.5 max-md:py-2 transition-[transform,opacity,border-color,background-color] duration-200 ${
          scrolled
            ? "liquid-glass max-md:!bg-none max-md:!bg-[#12131a]/95"
            : "bg-transparent border border-transparent"
        }`}
      >
        <nav className="flex items-center justify-between gap-4">
          <BrandLogo href="/" size="lg" onClick={handleLogoClick} />

          {/* Desktop Links */}
          <div className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.id}
                href={item.href}
                onClick={(e) => handleAnchorClick(e, item.id)}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                  activeSection === item.id
                    ? "bg-white/[0.09] text-white"
                    : "text-slate-300/80 hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            ))}
            {demoHref && (
              <Link
                href={demoHref}
                className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-slate-300/80 transition-colors duration-150 hover:text-white"
              >
                Demo
              </Link>
            )}
          </div>

          {/* Right Actions */}
          <div className="hidden md:flex items-center gap-3">
            {user ? (
              <UserNavMenu user={user} workspace={workspace} />
            ) : waitlistHref ? (
              <Button
                asChild
                className="btn-glass-layer rounded-full bg-primary text-primary-foreground hover:bg-primary/90 px-5 py-2 h-9 text-[13px] font-semibold tracking-tight shadow-lg shadow-primary/25 transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98]"
              >
                <Link href={waitlistHref}>
                  Join the waitlist
                  <ArrowRight className="ml-1.5 size-3.5" />
                </Link>
              </Button>
            ) : (
              <>
                <Link
                  href="/login"
                  className="px-3 py-1.5 text-[13px] font-medium text-slate-300 transition-colors hover:text-white"
                >
                  Log in
                </Link>
                <Button
                  asChild
                  className="btn-glass-layer rounded-full bg-primary text-primary-foreground hover:bg-primary/90 px-5 py-2 h-9 text-[13px] font-semibold tracking-tight shadow-lg shadow-primary/25 transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98]"
                >
                  <Link href="/signup">
                    Start for free
                    <ArrowRight className="ml-1.5 size-3.5" />
                  </Link>
                </Button>
              </>
            )}
          </div>

          {/* Mobile Controls */}
          <div className="flex items-center gap-2 md:hidden">
            {user ? (
              <UserNavMenu user={user} workspace={workspace} />
            ) : (
              <Button
                asChild
                className="h-10 rounded-full bg-primary px-4 text-sm font-semibold tracking-tight text-primary-foreground hover:bg-primary/90"
              >
                <Link href={waitlistHref ?? "/signup"}>
                  {waitlistHref ? (
                    <span>
                      Join<span className="max-[359px]:hidden"> the waitlist</span>
                    </span>
                  ) : (
                    "Start free"
                  )}
                </Link>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
              aria-label="Navigation menu"
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-menu"
              className="size-10 rounded-full border border-white/[0.12] bg-white/[0.05] text-slate-200 hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              {isMobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </Button>
          </div>
        </nav>
      </div>

      {/* Mobile Menu Drawer (Solid for crisp readability) */}
      {isMobileMenuOpen && (
        <div
          id="mobile-menu"
          className="mx-auto mt-2 max-w-[78rem] rounded-2xl border border-white/[0.12] bg-[#11141C] p-4 shadow-2xl md:hidden animate-in fade-in-0 slide-in-from-top-2 duration-150"
        >
          <div className="flex flex-col space-y-1 text-sm font-medium text-slate-300">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.id}
                href={item.href}
                onClick={(e) => handleAnchorClick(e, item.id)}
                className={`rounded-xl px-3.5 py-3 transition-colors ${
                  activeSection === item.id
                    ? "bg-white/[0.08] text-white font-semibold"
                    : "hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            ))}
            {demoHref && (
              <Link
                href={demoHref}
                onClick={() => setIsMobileMenuOpen(false)}
                className="rounded-xl px-3.5 py-3 hover:bg-white/[0.05] hover:text-white transition-colors"
              >
                See a demo delivery
              </Link>
            )}
            <Link
              href="/contact"
              onClick={() => setIsMobileMenuOpen(false)}
              className="rounded-xl px-3.5 py-3 hover:bg-white/[0.05] hover:text-white transition-colors"
            >
              Contact
            </Link>

            <div className="mt-3 pt-3 border-t border-white/[0.08] flex flex-col gap-2">
              {!user && waitlistHref ? (
                <Button
                  asChild
                  className="w-full rounded-full bg-white text-[#0B0D12] hover:bg-slate-200 py-3 h-auto text-sm font-semibold"
                >
                  <Link href={waitlistHref} onClick={() => setIsMobileMenuOpen(false)}>
                    Join the waitlist
                    <ArrowRight className="ml-1.5 size-4" />
                  </Link>
                </Button>
              ) : !user ? (
                <>
                  <Link
                    href="/login"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="rounded-full border border-white/[0.12] py-2.5 text-center text-slate-200 hover:bg-white/[0.05] transition-colors"
                  >
                    Log in
                  </Link>
                  <Button
                    asChild
                    className="w-full rounded-full bg-white text-[#0B0D12] hover:bg-slate-200 py-3 h-auto text-sm font-semibold"
                  >
                    <Link href="/signup" onClick={() => setIsMobileMenuOpen(false)}>
                      Start for free
                      <ArrowRight className="ml-1.5 size-4" />
                    </Link>
                  </Button>
                </>
              ) : (
                <Button
                  asChild
                  className="w-full rounded-full bg-white text-[#0B0D12] hover:bg-slate-200 py-3 h-auto text-sm font-semibold"
                >
                  <Link
                    href={workspace ? `/${workspace.slug}/deliveries` : "/new-workspace"}
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Open Workspace
                    <ArrowRight className="ml-1.5 size-4" />
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
