import type { MetadataRoute } from "next";
import { configuredAppOrigin } from "@/lib/app-origin";
import { BLOG_POSTS } from "@/lib/blog-data";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = (configuredAppOrigin() ?? "https://cinespace.pro").replace(/\/+$/, "");

  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1.0 },
    { url: `${origin}/waitlist`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${origin}/blog`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${origin}/demo`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${origin}/contact`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${origin}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/refunds`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/cookies`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/copyright`, changeFrequency: "yearly", priority: 0.3 },
  ];

  const blogRoutes: MetadataRoute.Sitemap = BLOG_POSTS.map((post) => ({
    url: `${origin}/blog/${post.slug}`,
    lastModified: post.date,
    changeFrequency: "monthly",
    priority: 0.7,
  }));

  return [...staticRoutes, ...blogRoutes];
}
