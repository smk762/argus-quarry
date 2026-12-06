import type { Metadata } from "next";

export const SITE_URL = "https://quarry.dragonhound.dev";
export const DESCRIPTION =
  "A replay of one real argus-quarry run against Wikimedia Commons: the licence each candidate carried, whether quarry landed or quarantined it, and the provenance it recorded.";

// The share card (public/og.png, 1200x630). URLs are relative: the layout's metadataBase makes them absolute.
const OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Argus Quarry in dark mode: the candidates page with subject, verdict and category filters above a row of hot air balloon photos from Wikimedia Commons, each marked Landed",
};

/**
 * Open Graph and Twitter card tags for one page. Next merges `openGraph` and `twitter` shallowly, so a page that only
 * set its title would keep the layout's og:title and og:url ("/"): every page passes its own.
 */
export function shareMetadata(title: string, path: string, description = DESCRIPTION): Metadata {
  return {
    openGraph: { type: "website", siteName: "Dragonhound Labs", title, description, url: path, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }] },
  };
}

/**
 * A page's share tags plus its canonical URL: absolute (metadataBase) and with the trailing slash the export serves.
 * It is set per page, never in the layout, or the 404 page would inherit the layout's and name "/" as its canonical.
 * `/records/` is one static file whatever its query string, so its canonical covers every `?subject=` / `?status=`
 * filter view too.
 */
export function pageMetadata(title: string, path: string, description = DESCRIPTION): Metadata {
  return { ...shareMetadata(title, path, description), alternates: { canonical: path } };
}

/** The pages worth indexing, for the sitemap. A record page is demo data, thin and near-identical: noindex. */
export const INDEXED_PATHS = ["/", "/records/"] as const;
