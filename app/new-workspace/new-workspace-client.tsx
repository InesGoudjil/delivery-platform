"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building2,
  Loader2,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { createTeamWorkspaceAction } from "@/app/actions/workspaces";

interface NewWorkspaceClientProps {
  /** False when the owner is at the workspace limit; a plan without team seats never gets here. */
  isEligible: boolean;
  limitMessage: string | null;
  primaryWorkspaceSlug: string;
}

export function NewWorkspaceClient({
  isEligible,
  limitMessage,
  primaryWorkspaceSlug,
}: NewWorkspaceClientProps) {
  const router = useRouter();

  const [brandName, setBrandName] = useState("");
  const [slug, setSlug] = useState("");
  const [accentColor, setAccentColor] = useState("#f5551d");
  const [defaultLanguage, setDefaultLanguage] = useState<"ar" | "en">("en");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setBrandName(val);
    const autoSlug = val
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    setSlug(autoSlug);
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandName.trim()) return;

    setIsSubmitting(true);
    setErrorMsg(null);

    const formData = new FormData();
    formData.append("brandName", brandName);
    formData.append("slug", slug);
    formData.append("accentColor", accentColor);
    formData.append("defaultLanguage", defaultLanguage);

    const res = await createTeamWorkspaceAction(formData);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to create workspace.");
      setIsSubmitting(false);
      return;
    }

    if (res.data?.slug) {
      router.push(`/${res.data.slug}/subscription`);
    } else {
      router.push("/");
    }
  };

  return (
    <div className="max-w-4xl mx-auto py-8 px-4 sm:px-6 space-y-8 animate-in fade-in duration-200">
      {/* Top Header Breadcrumb */}
      <div className="flex items-center justify-between border-b border-border pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs  text-muted-foreground uppercase tracking-wider mb-1">
            <Link href={`/${primaryWorkspaceSlug}`} className="hover:text-foreground transition-colors">
              Workspaces
            </Link>
            <ChevronRight className="size-3.5" />
            <span className="text-primary font-bold">New Workspace</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold font-heading text-foreground">
            {isEligible ? "Create a workspace" : "Workspace Limit Reached"}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isEligible
              ? "A separate workspace for another brand: its own clients, portfolio and plan. It starts on the free plan."
              : "You have reached the maximum number of workspaces for your account."}
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {!isEligible ? (
        <Card className="border border-border bg-card">
          <CardHeader>
            <CardTitle className="text-xl font-bold font-heading">Workspace limit reached</CardTitle>
            <CardDescription>{limitMessage}</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild size="sm" className="rounded-full text-xs font-bold">
              <Link href={`/${primaryWorkspaceSlug}`}>Back to your workspace</Link>
            </Button>
          </CardFooter>
        </Card>
      ) : (
        /* CREATION FORM: User is eligible (active plan with team seats) */
        <div className="space-y-6">
          <Card className="border border-border bg-card shadow-lg">
            <CardHeader>
              <CardTitle className="text-xl font-bold font-heading text-card-foreground">
                Set up your workspace
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                It&apos;s billed on its own, separately from your other workspaces. You choose its plan next.
              </CardDescription>
            </CardHeader>

            <form onSubmit={handleCreateWorkspace}>
              <CardContent className="space-y-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-foreground">
                    Studio or brand name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. CineSpace Post House"
                    value={brandName}
                    onChange={handleNameChange}
                    className="w-full bg-muted border border-border rounded-xl px-3.5 py-2.5 text-xs text-foreground focus:outline-none focus:border-primary transition-colors"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    This brand name will appear on client delivery portals and the workspace switcher.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-foreground">
                    Workspace URL Slug
                  </label>
                  <div className="flex items-center rounded-xl border border-border bg-muted overflow-hidden px-3 py-2 text-xs">
                    <span className="text-muted-foreground  mr-1">cinespace.pro/</span>
                    <input
                      type="text"
                      required
                      placeholder="my-team-studio"
                      value={slug}
                      onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                      className="bg-transparent border-none text-foreground  focus:outline-none flex-1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">
                      Brand Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="size-8 rounded-lg cursor-pointer border border-border bg-transparent p-0"
                      />
                      <input
                        type="text"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="bg-muted border border-border rounded-lg px-2.5 py-1.5 text-xs  text-foreground focus:outline-none flex-1"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">
                      Default Language
                    </label>
                    <select
                      value={defaultLanguage}
                      onChange={(e) => setDefaultLanguage(e.target.value as "ar" | "en")}
                      className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary cursor-pointer"
                    >
                      <option value="en">English (Default)</option>
                      <option value="ar">العربية (Arabic)</option>
                    </select>
                  </div>
                </div>
              </CardContent>

              <CardFooter className="flex items-center justify-between pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => router.back()}
                  className="rounded-full text-xs cursor-pointer"
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={isSubmitting || !brandName.trim()}
                  className="rounded-full text-xs font-bold bg-primary text-black hover:bg-primary/90 shadow-md shadow-primary/20 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                      Creating Workspace...
                    </>
                  ) : (
                    <>
                      <Building2 className="size-3.5 mr-1.5" />
                      Create workspace
                    </>
                  )}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
