// The opsec gate for imported docs. It fails closed: a hit refuses the import,
// and nothing is redacted. Loopback (127.0.0.1, localhost) and the `.env`
// placeholders (<GPU_HOST>, <LAN_HOST>, ...) are fine; anything that names a
// real machine, a home directory or a person is not.

// An IPv4 address is bounded by what can't continue it (a digit, or a dot and a digit; before it, a digit and a dot),
// not by \b: `host192.168.1.5`, `ip_10.0.0.7` and `box.10.0.0.7` have no such bound and must still be caught, while
// `1.10.0.0.7` (a longer dotted number) is left alone.
const V4_START = String.raw`(?<!\d|\d\.)`;
const V4_END = String.raw`(?!\d|\.\d)`;
const v4 = (body) => new RegExp(`${V4_START}${body}${V4_END}`, "g");

const PATTERNS = [
  ["private IPv4 address", v4(String.raw`(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}`)],
  ["link-local IPv4 address", v4(String.raw`169\.254\.\d{1,3}\.\d{1,3}`)],
  // 100.64.0.0/10, the shared (CGNAT) range Tailscale and other overlay networks hand their nodes.
  ["shared-address-space IPv4 address", v4(String.raw`100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}`)],
  // fe80::/10 (fe80-febf) link-local and fc00::/7 unique-local. Bounded like IPv4, not by \b: `ip_fe80::1` and
  // `nodefd00::2` are glued to a word, and `fd00::` ends in a colon. Only a digit or colon before it would make it part
  // of a longer address or number; a letter before it is a name it is glued to.
  ["link-local or unique-local IPv6 address", /(?<![\d:])(?:fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):[0-9a-f:]*:[0-9a-f:]*/gi],
  // Either separator, so a Windows or WSL path (\home\alice, \\wsl$\Ubuntu\home\alice) is caught too, and a remote one
  // (`rsync box:/home/alice`, `file:/Users/bob`). Only `C:\Users` behind a lone drive letter is left to the pattern
  // below, so it isn't reported twice; `/home` and `/root` are always caught here.
  ["home directory path", /(?:[\\/]home[\\/]|(?<!(?<!\w)[A-Za-z]:)[\\/]Users[\\/]|[\\/]root[\\/]|~[\\/])[\w.-]+/g],
  // Windows profiles, by drive letter; Windows paths are case-insensitive (c:\users\alice).
  ["home directory path", /\b[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][\w.-]+/gi],
  ["server path", /\/(?:srv|mnt|media|var\/www)\/[\w.-]+/g],
  // Starts only where a local part can (nothing of one before it), and every part is length-bounded (RFC 5321's 64
  // and 63), so a long run without an "@" (a hash, a base64 blob) is scanned in linear time, not quadratic.
  ["email address", /(?<![\w.%+-])[\w.%+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.[a-z]{2,63}\b/gi],
];

/**
 * The private denylist, from the environment (a CI secret, never committed): one term per line or comma. Where the
 * secret must be present (`OPSEC_DENYLIST_REQUIRED=1`: CI on this repo's own branches, the demo deploy), an empty one
 * throws rather than let the gate pass checking none of it. Elsewhere (a local run, a fork PR, which GitHub gives no
 * secrets) it is empty, and the check says so in its log.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function denylistFromEnv(env = process.env) {
  const terms = (env.OPSEC_DENYLIST ?? "")
    .split(/[\n,]/)
    .map((term) => term.trim())
    .filter(Boolean);
  if (!terms.length && env.OPSEC_DENYLIST_REQUIRED === "1") {
    throw new Error("OPSEC_DENYLIST is empty or unset, and OPSEC_DENYLIST_REQUIRED=1 says this run needs it");
  }
  return terms;
}

/**
 * Every hit in `text`, as `{ kind, match, line }`. The denylist is matched
 * case-insensitively and its hits never echo the term, so a CI log cannot
 * leak what the secret holds.
 */
export function opsecHits(text, denylist = []) {
  const hits = [];
  const lineIn = lineIndex(text);
  for (const [kind, pattern] of PATTERNS) {
    for (const found of text.matchAll(pattern)) hits.push({ kind, match: found[0], line: lineIn(found.index) });
  }
  hits.push(...denylistHits(text, denylist));
  return hits.sort((a, b) => a.line - b.line);
}

/** `index -> 1-based line` for `text`: the line starts are found once, then each lookup is a binary search. */
function lineIndex(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * The denylist's hits alone, as `{ kind, match: "(withheld)", line }`: checked in every published file, binary or
 * not, since a term the secret names is never a false positive worth skipping.
 */
export function denylistHits(text, denylist = []) {
  const hits = [];
  // Lowercasing can change a string's length ("İ" becomes two code units), so a denylist index is an index into
  // `lower`, and its line is counted there; newlines are never touched by it.
  const lower = text.toLowerCase();
  const lineIn = lineIndex(lower);
  for (const raw of denylist) {
    const term = raw.trim().toLowerCase();
    if (!term) continue; // an empty term matches everywhere and would never advance
    let from = 0;
    for (;;) {
      const index = lower.indexOf(term, from);
      if (index < 0) break;
      hits.push({ kind: "denylisted term", match: "(withheld)", line: lineIn(index) });
      from = index + term.length;
    }
  }
  return hits;
}
