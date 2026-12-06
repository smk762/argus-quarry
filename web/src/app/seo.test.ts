// Search-engine metadata (#78): which pages are indexed, and what the sitemap and robots.txt say.
import { describe, expect, it } from "vitest";

import { generateMetadata } from "@/app/record/[id]/page";
import { metadata as recordsMetadata } from "@/app/records/page";
import robots from "@/app/robots";
import { SITE_URL } from "@/app/siteMetadata";
import sitemap from "@/app/sitemap";
import { tape } from "@/lib/tape";

describe("seo", () => {
  it("lists only the home page and the candidate list in the sitemap", () => {
    expect(sitemap().map((e) => e.url)).toEqual([`${SITE_URL}/`, `${SITE_URL}/records/`]);
  });

  it("points robots.txt at the sitemap", () => {
    expect(robots().sitemap).toBe(`${SITE_URL}/sitemap.xml`);
  });

  it("gives /records/ (and so every filter view of it) /records/ as its canonical", () => {
    expect(recordsMetadata.alternates?.canonical).toBe("/records/");
  });

  it("keeps a record page out of the index but follows its links", async () => {
    const id = tape.records[0].id;
    const meta = await generateMetadata({ params: Promise.resolve({ id }) });
    expect(meta.alternates?.canonical).toBe(`/record/${id}/`);
    expect(meta.robots).toEqual({ index: false, follow: true });
  });
});
