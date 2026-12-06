import type { MetadataRoute } from "next";

import { INDEXED_PATHS, SITE_URL } from "./siteMetadata";

// Built once into out/sitemap.xml by the static export.
export const dynamic = "force-static";

/** Only the pages that should be indexed: the home page and the candidate list (record pages are noindex). */
export default function sitemap(): MetadataRoute.Sitemap {
  return INDEXED_PATHS.map((path) => ({ url: `${SITE_URL}${path}` }));
}
