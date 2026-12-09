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
//   - every page but the not-found ones names its own absolute URL as its one canonical
//   - no home or server path, private address or email address in any published file that isn't a binary format
//     (pages, the tape, stylesheets, scripts, data payloads, _headers, and any other text, whatever its extension)
//   - the whole export stays small (Cloudflare Pages caps a file at 25 MiB; this site aims under 30 MB in all)
//
//   node scripts/check-static.mjs [outDir]   (run by `npm run build`)
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { denylistFromEnv, denylistHits, opsecHits } from "./opsec.mjs";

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
// Empty, the private-term check passes everything: say so in the log (CI requires the secret where it has one).
if (!denylist.length) console.log("check-static: OPSEC_DENYLIST is empty, so the private denylist is not checked");
const ACCEPTED = new Set(["PD", "CC0"]);
// A tape record id: letters, digits, `_` and `-`, with a `.` only after the first character (so never `.` or `..`).
const SAFE_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

// Another origin: protocol-relative or with a scheme other than data:/blob: (a page-relative path has neither). Leading
// C0 controls and spaces are what a browser strips before parsing a URL; `\` reads as `/` in an http(s) URL.
const REMOTE_URL = /^[\x00-\x20]*(?:(?!data:|blob:)[a-z][\w+.-]*:|[\\/]{2})/i;
// A browser removes ASCII tab and newline anywhere in a URL before it parses it ("ht\ttps://" is "https://").
const isRemote = (url) => REMOTE_URL.test(String(url).replace(/[\t\n\r]/g, ""));
// Named character references a URL could hide behind; the numeric forms (&#104; &#x68;) are decoded generally.
const NAMED_REFS = { amp: "&", colon: ":", sol: "/", bsol: "\\", Tab: "\t", NewLine: "\n", period: ".", quot: '"', apos: "'", lt: "<", gt: ">", lpar: "(", rpar: ")", num: "#", nbsp: "\u00a0" };
/** An attribute value as the browser reads it: character references decoded (`&#104;ttps:` is `https:`). */
const decodeHtml = (value) =>
  value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (ref, hex, dec, name) => {
    if (hex || dec) {
      const code = parseInt(hex ?? dec, hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    }
    return Object.hasOwn(NAMED_REFS, name) ? NAMED_REFS[name] : ref;
  });
/** A CSS token as the browser reads it: escapes decoded (`\68 ttps:` and `h\ttps:` are `https:`). */
const decodeCss = (value) =>
  value.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([^\n0-9a-f]))/gi, (_, hex, ch) =>
    hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff) || 0xfffd) : ch,
  );
/** A JS string literal's escapes decoded (`"\x68ttps:"` and `"\u0068ttps:"` are `"https:"`). */
const decodeJs = (value) =>
  value.replace(/\\(?:x([0-9a-f]{2})|u\{([0-9a-f]+)\}|u([0-9a-f]{4})|(.))/gis, (_, x, ub, u, ch) =>
    x || ub || u ? String.fromCodePoint(Math.min(parseInt(x ?? ub ?? u, 16), 0x10ffff)) : ch,
  );
const TAG = /<([a-z][\w-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTR = /([^\s"'>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
// An unquoted url() may hold escapes, and a hex escape may end in the one space it swallows (`url(\68 ttps:...)`).
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|((?:\\[0-9a-f]{1,6}[ \t\n\r\f]?|\\[^\n0-9a-f]|[^)\s\\])*))\s*\)/gi;
// CSS functions that load a bare string, no url() around it: image-set("a.png" 1x), cross-fade(), src("x").
const CSS_STRING_LOADERS = /(?:-webkit-)?(?:image-set|cross-fade)\s*\(|(?<![\w-])src\s*\(/gi;
const CSS_STRING = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g;
/** The argument text of the CSS function whose "(" ends at `open` (up to its matching ")"), quotes respected. */
function cssArgs(text, open) {
  let depth = 1;
  for (let i = open, quote = ""; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return text.slice(open, i);
  }
  return text.slice(open);
}
// `@import "x.css"`: the string form, which CSS_URL does not see (`@import url(...)` it does).
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
// Inline scripts: the body of every <script> without a src attribute (a src one is an attribute load, checked as such).
// Its attributes are parsed, not searched, so `data-src=` or "src=" inside another value doesn't hide the body.
const SCRIPT = /<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/script>/gi;
// What an inline script would load, by the call or assignment that loads it, with a string-literal URL. A URL that is
// only mentioned (a link in the RSC payload) loads nothing and is not matched; one built at runtime is the CSP's to
// stop, but a template literal's fixed head (`https://host/${id}`, up to its first `${`) is matched: that names the
// origin. `import x from "..."` and `import "..."` count as well as `import("...")`.
const STR = String.raw`(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|\x60((?:[^\x60\\$]|\\.|\$(?!\{))*)(?:\x60|\$\{))`;
const SCRIPT_LOADS = [
  new RegExp(String.raw`\b(?:fetch|import|importScripts|sendBeacon|new\s+(?:Worker|SharedWorker|EventSource|WebSocket|Audio))\s*\(\s*${STR}`, "g"),
  new RegExp(String.raw`\.open\s*\(\s*${STR}\s*,\s*${STR}`, "g"), // XMLHttpRequest: method, then URL
  new RegExp(String.raw`\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?${STR}`, "g"),
  new RegExp(String.raw`\.(?:src|srcset|data|poster|background)\s*=\s*${STR}`, "g"),
  // A <link>'s href loads (a stylesheet, a preload); `location.href =` only navigates, so it is left out.
  new RegExp(String.raw`(?<!\blocation)\.href\s*=\s*${STR}`, "g"),
  new RegExp(String.raw`\.setAttribute\s*\(\s*["'\x60](?:src|srcset|href|data|poster|background)["'\x60]\s*,\s*${STR}`, "g"),
];
const DOCUMENT_WRITE = new RegExp(String.raw`\bdocument\.write(?:ln)?\s*\(\s*${STR}`, "g");
// Binary formats whose bytes the path/address patterns are not run over, each with the signature its bytes must start
// with: a file is exempt only if it is what its extension says, so text (NUL bytes or not) saved under a .png or .webp
// name is scanned. Everything else in the export is scanned whatever its extension (or none): an allow-list of text
// formats would pass a .md, .csv or .yml silently. Formats with no reliable signature (.br, .eot) and PDFs (plain-text
// metadata) are always scanned, and the private denylist is checked in every file, exempt or not.
const at = (offset, ...bytes) => (b) => bytes.every((v, i) => b[offset + i] === v);
const ascii = (offset, text) => at(offset, ...Buffer.from(text, "latin1"));
const ftyp = ascii(4, "ftyp");
const SIGNATURES = {
  png: [at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
  jpg: [at(0, 0xff, 0xd8, 0xff)],
  jpeg: [at(0, 0xff, 0xd8, 0xff)],
  gif: [ascii(0, "GIF87a"), ascii(0, "GIF89a")],
  webp: [(b) => ascii(0, "RIFF")(b) && ascii(8, "WEBP")(b)],
  avif: [ftyp],
  ico: [at(0, 0, 0, 1, 0)],
  bmp: [ascii(0, "BM")],
  tif: [at(0, 0x49, 0x49, 0x2a, 0), at(0, 0x4d, 0x4d, 0, 0x2a)],
  tiff: [at(0, 0x49, 0x49, 0x2a, 0), at(0, 0x4d, 0x4d, 0, 0x2a)],
  woff: [ascii(0, "wOFF")],
  woff2: [ascii(0, "wOF2")],
  ttf: [at(0, 0, 1, 0, 0), ascii(0, "true")],
  otf: [ascii(0, "OTTO")],
  mp3: [ascii(0, "ID3"), (b) => b[0] === 0xff && (b[1] & 0xe0) === 0xe0],
  mp4: [ftyp],
  webm: [at(0, 0x1a, 0x45, 0xdf, 0xa3)],
  ogg: [ascii(0, "OggS")],
  wav: [(b) => ascii(0, "RIFF")(b) && ascii(8, "WAVE")(b)],
  wasm: [at(0, 0, 0x61, 0x73, 0x6d)],
  zip: [at(0, 0x50, 0x4b, 0x03, 0x04), at(0, 0x50, 0x4b, 0x05, 0x06)],
  gz: [at(0, 0x1f, 0x8b)],
  zst: [at(0, 0x28, 0xb5, 0x2f, 0xfd)],
};
/** Whether `bytes` are the binary format `file`'s extension names (by its signature), so the pattern scan may skip it. */
const verifiedBinary = (file, bytes) =>
  (SIGNATURES[/\.([^./\\]+)$/.exec(file)?.[1].toLowerCase()] ?? []).some((matches) => matches(bytes));
const HTML_FILE = /\.html?$/i;
// Attributes that make the browser fetch something. `href` counts everywhere but a plain link out (<a>, <area>).
// `action` / `formaction` load nothing but send what a visitor types there, which is as much an outbound publication.
const LOADS = new Set(["src", "href", "xlink:href", "poster", "data", "background", "action", "formaction"]);
// <meta> link-preview URLs: a crawler fetches them for any link to the page, so they must be the site's own (they are
// absolute by spec, so a same-origin URL is allowed; the site's origin is its home page's canonical).
const PREVIEW_META = /^(?:og:(?:image|video|audio)(?::(?:url|secure_url))?|twitter:(?:image|player)(?::src)?)$/;
const SRCSETS = new Set(["srcset", "imagesrcset"]);
// <link> rels that only describe a URL: the browser fetches nothing for them (a canonical names the page's own public
// URL, absolute). A link loads if any one of its rel tokens is outside this set ("alternate stylesheet" does).
const NAMING_RELS = new Set(["canonical", "alternate", "author", "license", "help", "next", "prev", "bookmark", "me"]);
// Next's not-found pages: served for any missing path, so they have no URL of their own to name.
const NOT_FOUND_PAGES = new Set(["404.html", "404/index.html", "_not-found/index.html"]);

/** A tag's attribute text as a map of lowercased names to decoded values (the first of a repeated one). */
function attrsOf(text) {
  const map = new Map();
  for (const m of text.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    if (!map.has(name)) map.set(name, decodeHtml(m[2] ?? m[3] ?? m[4]));
  }
  return map;
}

/** Every tag in `html` as its lowercased name and a map of its decoded attributes. */
function* tagsOf(html) {
  for (const [, rawName, attrs] of html.matchAll(TAG)) yield [rawName.toLowerCase(), attrsOf(attrs)];
}

const relTokens = (attrs) => (attrs.get("rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** The href of every <link rel="canonical"> in `html`. */
const canonicalsOf = (html) =>
  [...tagsOf(html)].filter(([tag, attrs]) => tag === "link" && relTokens(attrs).includes("canonical")).map(([, attrs]) => attrs.get("href") ?? "");

/** Every url() or string @import in a stylesheet's `text` that loads from another origin. */
function foreignCss(where, text) {
  const found = [];
  for (const m of text.matchAll(CSS_URL)) if (isRemote(decodeCss(m[1] ?? m[2] ?? m[3]))) found.push(`${where} url(${m[1] ?? m[2] ?? m[3]})`);
  for (const m of text.matchAll(CSS_IMPORT)) if (isRemote(decodeCss(m[1] ?? m[2]))) found.push(`${where} @import ${m[1] ?? m[2]}`);
  for (const fn of text.matchAll(CSS_STRING_LOADERS)) {
    for (const m of cssArgs(text, fn.index + fn[0].length).matchAll(CSS_STRING)) {
      if (isRemote(decodeCss(m[1] ?? m[2]))) found.push(`${where} ${fn[0].replace(/\s+/g, "")}${m[1] ?? m[2]})`);
    }
  }
  return found;
}

/** Every string-literal URL an inline script's `body` would load from another origin. */
function foreignScript(body, siteOrigin) {
  const found = [];
  const literal = (m) => {
    const groups = m.slice(1).filter((g) => g !== undefined);
    return decodeJs(groups[groups.length - 1]); // the URL is the last literal (XHR open names its method first)
  };
  for (const pattern of SCRIPT_LOADS) {
    for (const m of body.matchAll(pattern)) if (isRemote(literal(m))) found.push(`<script> ${m[0].slice(0, 100)}`);
  }
  for (const m of body.matchAll(DOCUMENT_WRITE)) {
    for (const load of foreignLoads(literal(m), siteOrigin)) found.push(`<script> document.write ${load}`);
  }
  return found;
}

/** Whether `url` is an absolute URL on `origin` (a malformed one is not). */
const onOrigin = (url, origin) => {
  try {
    return origin !== undefined && new URL(url).origin === origin;
  } catch {
    return false;
  }
};

/** Every URL in `html` the page would load from another origin than `siteOrigin`, as `<tag attr=url>` strings. */
function foreignLoads(html, siteOrigin) {
  const found = [];
  const css = (where, text) => found.push(...foreignCss(where, text));
  for (const [tag, attrs] of tagsOf(html)) {
    // <meta http-equiv="refresh" content="0; url=https://..."> sends the visitor (and a Referer) to another origin.
    if (tag === "meta" && (attrs.get("http-equiv") ?? "").toLowerCase() === "refresh") {
      const target = /\burl\s*=\s*["']?([^"';]*)/i.exec(attrs.get("content") ?? "")?.[1]?.trim();
      if (target && isRemote(target)) found.push(`<meta refresh url=${target}>`);
    }
    const preview = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    if (tag === "meta" && PREVIEW_META.test(preview)) {
      const url = (attrs.get("content") ?? "").trim();
      if (isRemote(url) && !onOrigin(url, siteOrigin)) found.push(`<meta ${preview} content=${url}>`);
    }
    const rels = relTokens(attrs);
    const naming = tag === "link" && rels.length > 0 && rels.every((r) => NAMING_RELS.has(r));
    for (const [name, value] of attrs) {
      if (name === "style") css(`<${tag} style>`, value);
      // An <iframe srcdoc> is a whole document: whatever it loads, the page loads.
      else if (name === "srcdoc") for (const load of foreignLoads(value, siteOrigin)) found.push(`<${tag} srcdoc> ${load}`);
      else if (SRCSETS.has(name)) {
        for (const candidate of value.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url && isRemote(url)) found.push(`<${tag} ${name}=${url}>`);
        }
      } else if (LOADS.has(name) && !(name === "href" && (tag === "a" || tag === "area" || naming)) && isRemote(value)) {
        found.push(`<${tag} ${name}=${value}>`);
      }
    }
  }
  for (const [, body] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css("<style>", body);
  for (const [, attrs, body] of html.matchAll(SCRIPT)) if (!attrsOf(attrs).has("src")) found.push(...foreignScript(body, siteOrigin));
  return found;
}

// The site's own origin, from its home page's one canonical (checked below like every page's).
const home = join(out, "index.html");
const homeCanonicals = existsSync(home) ? canonicalsOf(readFileSync(home, "utf8")) : [];
const siteOrigin = homeCanonicals.length === 1 && /^https:\/\//.test(homeCanonicals[0]) ? new URL(homeCanonicals[0]).origin : undefined;
for (const file of files.filter((f) => HTML_FILE.test(f))) {
  const html = readFileSync(file, "utf8");
  if (!html.includes('http-equiv="Content-Security-Policy"')) problems.push(`${file} has no CSP <meta>`);
  for (const load of foreignLoads(html, siteOrigin)) problems.push(`${file} loads from another origin: ${load.slice(0, 120)}`);
  const page = relative(out, file).split(/[\\/]/).join("/");
  if (NOT_FOUND_PAGES.has(page)) continue;
  // The page's own path as the export serves it (trailingSlash): index.html is /, records/index.html is /records/.
  const own = `/${page.replace(/(?:^|\/)index\.html$/, "/").replace(/^\/+/, "")}`;
  const canonicals = canonicalsOf(html);
  if (canonicals.length !== 1) problems.push(`${file} has ${canonicals.length} canonical links, not one`);
  else if (!/^https:\/\/[^/]+\//.test(canonicals[0]) || new URL(canonicals[0]).pathname !== own) {
    problems.push(`${file} names ${canonicals[0].slice(0, 120)} as its canonical, not its own absolute URL (${own})`);
  }
}
for (const file of files.filter((f) => f.toLowerCase().endsWith(".css") && !lstatSync(f).isSymbolicLink())) {
  for (const load of foreignCss("", readFileSync(file, "utf8"))) {
    problems.push(`${file} loads from another origin:${load.slice(0, 120)}`);
  }
}
// Pages, the tape, stylesheets, JS chunks, RSC payloads and _headers alike: a path or address baked into any of them
// is published whatever the CSP blocks.
for (const file of files.filter((f) => !lstatSync(f).isSymbolicLink())) {
  const bytes = readFileSync(file);
  const text = bytes.toString("utf8");
  const hits = verifiedBinary(file, bytes) ? denylistHits(text, denylist) : opsecHits(text, denylist);
  for (const hit of hits) problems.push(`${file}:${hit.line}: ${hit.kind} (${hit.match})`);
}
if (!existsSync(join(out, "_headers"))) problems.push("no _headers file");

const root = join(out, "tape");
const tapeJson = join(root, "tape.json");
if (!existsSync(tapeJson)) problems.push(`no tape at ${tapeJson}`);
else {
  const text = readFileSync(tapeJson, "utf8");
  const tape = JSON.parse(text);
  const listed = new Set(["tape.json"]);
  if (!Array.isArray(tape.records)) problems.push(`${tapeJson} has no records list`);
  for (const record of Array.isArray(tape.records) ? tape.records : []) {
    // A record missing what the checks read is a problem of its own, not a TypeError that hides every other one.
    const missing = ["id", "verdict", "licence"].filter((k) => record?.[k] == null);
    if (missing.length) {
      problems.push(`tape record ${JSON.stringify(record?.id ?? record).slice(0, 60)} has no ${missing.join(", ")}`);
      continue;
    }
    // The id names a page and a thumb on disk: one that isn't a plain name (`..`, a separator) could point a check at
    // the wrong file, so it is a problem of its own and no path is built from it.
    if (typeof record.id !== "string" || !SAFE_ID.test(record.id)) {
      problems.push(`tape record id ${JSON.stringify(record.id).slice(0, 60)} is not a plain name`);
      continue;
    }
    if (record.category === "identity") problems.push(`${record.id} is an identity record`);
    const cleared = record.verdict === "landed" && ACCEPTED.has(record.licence.normalised);
    if (record.image && typeof record.image.src !== "string") {
      // Reported, not thrown: a TypeError from join() would hide every other problem.
      problems.push(`${record.id}: malformed image ${JSON.stringify(record.image).slice(0, 60)}`);
    } else if (record.image) {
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
