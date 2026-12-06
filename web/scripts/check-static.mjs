// Post-build check for the hosted demo (`make pages`): the export is pure static files, and it publishes nothing it
// must not.
//
//   - every page carries the hash-based CSP <meta>, and _headers is there for the host
//   - no page or stylesheet loads anything from another origin (no <img>, <script>, <link>, url() or @import to
//     Commons or anywhere else)
//   - the tape is in the export, with no identity record
//   - an image file exists only for a record that landed with a PD or CC0 licence, every such record has its file,
//     and there is no other file under tape/ (so nothing of a quarantined or excluded candidate can be fetched)
//   - every record has its own page
//   - no home or server path, private address or email address in any published text file (pages, the tape,
//     stylesheets, scripts, data payloads, _headers)
//   - the whole export stays small (Cloudflare Pages caps a file at 25 MiB; this site aims under 30 MB in all)
//
//   node scripts/check-static.mjs [outDir]   (run by `npm run build`)
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { denylistFromEnv, opsecHits } from "./opsec.mjs";

const out = process.argv[2] ?? "out";
const problems = [];
// Files and symlinks alike: a static export has no reason to hold a link, and a host that follows one would publish
// whatever it points at, past the inventory and the size budget. Every link is a problem of its own.
const list = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() || e.isSymbolicLink())
        .map((e) => join(e.parentPath, e.name))
    : [];
const files = list(out);
for (const file of files) if (lstatSync(file).isSymbolicLink()) problems.push(`${file} is a symlink`);
const denylist = denylistFromEnv();
const ACCEPTED = new Set(["PD", "CC0"]);

// Another origin: protocol-relative or with a scheme other than data:/blob: (a page-relative path has neither).
const REMOTE = /^\s*(?:(?!data:|blob:)[a-z][\w+.-]*:|\/\/)/i;
const TAG = /<([a-z][\w-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTR = /([^\s"'>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
// `@import "x.css"`: the string form, which CSS_URL does not see (`@import url(...)` it does).
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
// Every file in the export a browser or host reads as text: each is scanned for what must not be published.
const TEXT_FILE = /(?:\.(?:html?|css|m?js|json|txt|map|svg|xml|webmanifest)|(?:^|[\\/])_(?:headers|redirects))$/i;
// Attributes that make the browser fetch something. `href` counts everywhere but a plain link out (<a>, <area>).
const LOADS = new Set(["src", "href", "xlink:href", "poster", "data", "background"]);
const SRCSETS = new Set(["srcset", "imagesrcset"]);

/** Every url() or string @import in a stylesheet's `text` that loads from another origin. */
function foreignCss(where, text) {
  const found = [];
  for (const m of text.matchAll(CSS_URL)) if (REMOTE.test(m[1] ?? m[2] ?? m[3])) found.push(`${where} url(${m[1] ?? m[2] ?? m[3]})`);
  for (const m of text.matchAll(CSS_IMPORT)) if (REMOTE.test(m[1] ?? m[2])) found.push(`${where} @import ${m[1] ?? m[2]}`);
  return found;
}

/** Every URL in `html` the page would load from another origin, as `<tag attr=url>` strings. */
function foreignLoads(html) {
  const found = [];
  const css = (where, text) => found.push(...foreignCss(where, text));
  for (const [, rawName, attrs] of html.matchAll(TAG)) {
    const tag = rawName.toLowerCase();
    for (const m of attrs.matchAll(ATTR)) {
      const name = m[1].toLowerCase();
      const value = m[2] ?? m[3] ?? m[4];
      if (name === "style") css(`<${tag} style>`, value);
      else if (SRCSETS.has(name)) {
        for (const candidate of value.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url && REMOTE.test(url)) found.push(`<${tag} ${name}=${url}>`);
        }
      } else if (LOADS.has(name) && !(name === "href" && (tag === "a" || tag === "area")) && REMOTE.test(value)) {
        found.push(`<${tag} ${name}=${value}>`);
      }
    }
  }
  for (const [, body] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css("<style>", body);
  return found;
}

for (const file of files.filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(file, "utf8");
  if (!html.includes('http-equiv="Content-Security-Policy"')) problems.push(`${file} has no CSP <meta>`);
  for (const load of foreignLoads(html)) problems.push(`${file} loads from another origin: ${load.slice(0, 120)}`);
}
for (const file of files.filter((f) => f.toLowerCase().endsWith(".css") && !lstatSync(f).isSymbolicLink())) {
  for (const load of foreignCss("", readFileSync(file, "utf8"))) {
    problems.push(`${file} loads from another origin:${load.slice(0, 120)}`);
  }
}
// Pages, the tape, stylesheets, JS chunks, RSC payloads and _headers alike: a path or address baked into any of them
// is published whatever the CSP blocks.
for (const file of files.filter((f) => TEXT_FILE.test(relative(out, f)) && !lstatSync(f).isSymbolicLink())) {
  for (const hit of opsecHits(readFileSync(file, "utf8"), denylist)) problems.push(`${file}:${hit.line}: ${hit.kind} (${hit.match})`);
}
if (!existsSync(join(out, "_headers"))) problems.push("no _headers file");

const root = join(out, "tape");
const tapeJson = join(root, "tape.json");
if (!existsSync(tapeJson)) problems.push(`no tape at ${tapeJson}`);
else {
  const text = readFileSync(tapeJson, "utf8");
  const tape = JSON.parse(text);
  const listed = new Set(["tape.json"]);
  for (const record of tape.records) {
    if (record.category === "identity") problems.push(`${record.id} is an identity record`);
    const cleared = record.verdict === "landed" && ACCEPTED.has(record.licence.normalised);
    if (record.image) {
      if (!cleared) problems.push(`${record.id} is ${record.verdict} (${record.licence.raw}) but has an image`);
      if (record.image.src !== `thumbs/${record.id}.webp`) problems.push(`${record.id}: unexpected image path ${record.image.src}`);
      listed.add(record.image.src);
      if (!existsSync(join(root, record.image.src))) problems.push(`tape file missing: ${record.image.src}`);
    } else if (cleared) problems.push(`${record.id} landed with ${record.licence.raw} but has no image`);
    if (!existsSync(join(out, "record", record.id, "index.html"))) problems.push(`no page for record ${record.id}`);
  }
  for (const path of list(root)) {
    const rel = relative(root, path);
    if (!listed.has(rel)) problems.push(`tape/${rel} is on disk but no cleared record lists it`);
  }
}

const MiB = 1024 * 1024;
let total = 0;
for (const file of files) {
  if (lstatSync(file).isSymbolicLink()) continue; // already a problem; a dangling one has no size to read
  const size = statSync(file).size;
  total += size;
  if (size > 25 * MiB) problems.push(`${file} is ${(size / MiB).toFixed(1)} MiB, over Cloudflare Pages' 25 MiB file cap`);
}
if (total > 30 * 1000 * 1000) problems.push(`the export is ${(total / MiB).toFixed(1)} MiB, over the 30 MB budget`);

if (problems.length) {
  console.error(`check-static: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-static: ${files.length} files, ${(total / MiB).toFixed(2)} MiB, pure static, CSP on every page, images for landed PD/CC0 records only`);
