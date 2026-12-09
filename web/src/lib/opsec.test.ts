// The opsec gate (scripts/opsec.mjs): what it must refuse, and that a bad denylist can't hang it.
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { denylistFromEnv, opsecHits } from "../../scripts/opsec.mjs";

const OPSEC = new URL("../../scripts/opsec.mjs", import.meta.url).href;
const kinds = (text: string, denylist: string[] = []) => opsecHits(text, denylist).map((h) => h.kind);

describe("denylistFromEnv", () => {
  it("fails closed where the denylist is required and missing", () => {
    for (const OPSEC_DENYLIST of [undefined, "", " , \n"]) {
      expect(() => denylistFromEnv({ OPSEC_DENYLIST, OPSEC_DENYLIST_REQUIRED: "1" })).toThrow(/OPSEC_DENYLIST is empty/);
    }
    expect(denylistFromEnv({ OPSEC_DENYLIST: "alice, bob\ncarol", OPSEC_DENYLIST_REQUIRED: "1" })).toEqual(["alice", "bob", "carol"]);
    expect(denylistFromEnv({})).toEqual([]); // a local run or a fork PR: not required
  });
});

describe("opsecHits", () => {
  it("refuses a CGNAT / Tailscale address and keeps public 100.x addresses", () => {
    expect(kinds("node at 100.101.102.103")).toEqual(["shared-address-space IPv4 address"]);
    expect(kinds("edge 100.64.0.1 and 100.127.255.254")).toHaveLength(2);
    expect(kinds("public 100.63.0.1 and 100.128.0.1")).toEqual([]);
  });

  it("refuses every fe80::/10 link-local IPv6 prefix, not just fe80", () => {
    for (const ip of ["fe80::1:2", "fe9a::1:2", "feab::dead:beef", "febf::1:2"]) {
      expect(kinds(`addr ${ip}`)).toEqual(["link-local or unique-local IPv6 address"]);
    }
    expect(kinds("addr fec0::1:2")).toEqual([]);
  });

  it("refuses Windows and WSL home directories, by either separator", () => {
    for (const path of ["C:\\Users\\alice\\notes", "c:\\users\\alice", "C:/Users/alice", "D:\\Documents and Settings\\bob", "\\\\wsl$\\Ubuntu\\home\\alice"]) {
      expect(kinds(`at ${path}`)).toEqual(["home directory path"]);
    }
    expect(kinds("at /home/alice and ~/notes")).toEqual(["home directory path", "home directory path"]);
    expect(kinds("C:\\Program Files\\app and https://example.org/users/1")).toEqual([]);
  });

  it("reports a denylist hit on its own line when text before it grows on lowercasing", () => {
    // "İ" lowercases to two code units: an index into the lowercased text runs past the term in the original.
    const text = `${"İ".repeat(20)}\nsecret\n\n\n\n\n`;
    expect(opsecHits(text, ["SECRET"])).toEqual([{ kind: "denylisted term", match: "(withheld)", line: 2 }]);
  });

  it("skips an empty or blank denylist term instead of looping forever", () => {
    // In a child with a deadline: a gate that loops would hang this runner, not fail it.
    const script = `import(${JSON.stringify(OPSEC)}).then((m) => console.log(JSON.stringify(m.opsecHits("hello secret world", ["", "   ", "SECRET"]).map((h) => h.kind))))`;
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 3000 });
    expect(run.signal).toBeNull();
    expect(JSON.parse(run.stdout)).toEqual(["denylisted term"]);
  });

  it("refuses an IPv4 address glued to a word, and leaves longer dotted numbers alone", () => {
    expect(kinds("host192.168.1.5 ip_10.0.0.7 x169.254.0.9 n100.64.0.1")).toEqual([
      "private IPv4 address",
      "private IPv4 address",
      "link-local IPv4 address",
      "shared-address-space IPv4 address",
    ]);
    expect(kinds("version 1.10.0.0.1 and 10.0.0.1.5 and 210.0.0.1")).toEqual([]);
    expect(kinds("ends a sentence: 10.0.0.7.")).toEqual(["private IPv4 address"]);
  });

  it("numbers each hit's line, however many hits a long text has", () => {
    const text = ["ok", "at /home/a", "", "ip 10.0.0.1 and /root/x", ...Array(2000).fill("10.0.0.2")].join("\n");
    const hits = opsecHits(text, ["ok"]);
    expect(hits.slice(0, 4).map((h) => [h.line, h.kind])).toEqual([
      [1, "denylisted term"],
      [2, "home directory path"],
      [4, "private IPv4 address"],
      [4, "home directory path"],
    ]);
    expect(hits.at(-1)?.line).toBe(2004);
  });

  it("scans a text with many hits in linear time, not quadratic", () => {
    // 20,000 hits over ~600 KB: counting each hit's line from the start took seconds; one line index takes milliseconds.
    const text = Array(20000).fill("host 10.0.0.1 and pad pad pad").join("\n");
    const started = performance.now();
    expect(opsecHits(text)).toHaveLength(20000);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("refuses a remote home path after host:, and reports a Windows profile once", () => {
    for (const text of ["rsync -a dragon:/home/smk/data", "scp box:/root/keys", "file:/Users/bob", "D:/home/x"]) {
      expect(kinds(text)).toEqual(["home directory path"]);
    }
    expect(kinds("C:\\Users\\alice")).toEqual(["home directory path"]);
  });

  it("refuses a link-local or unique-local IPv6 address glued to a word or ending in a colon", () => {
    for (const text of ["ip_fe80::1", "hostfd12::5", "nodefd00::2", "fd00::"]) {
      expect(kinds(text)).toEqual(["link-local or unique-local IPv6 address"]);
    }
    expect(kinds("2001:db8::fe80:1 and sha abcdef0123456789")).toEqual([]);
  });

  it("refuses a private IPv4 address after a dot that ends a name", () => {
    expect(kinds("gpu.192.168.1.5 box.10.0.0.7")).toEqual(["private IPv4 address", "private IPv4 address"]);
  });

  it("still finds an email address, and scans a long run without an @ in linear time", () => {
    expect(kinds("mail someone.else+tag@example.org now")).toEqual(["email address"]);
    // In a child with a deadline: the old pattern took ~5 s on 80k chars like these (quadratic backtracking).
    const script = `import(${JSON.stringify(OPSEC)}).then((m) => console.log(JSON.stringify(m.opsecHits("a.".repeat(200000)).length)))`;
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 3000 });
    expect(run.signal).toBeNull();
    expect(JSON.parse(run.stdout)).toBe(0);
  });
});
