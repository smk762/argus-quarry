// The opsec gate (scripts/opsec.mjs): what it must refuse, and that a bad denylist can't hang it.
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { opsecHits } from "../../scripts/opsec.mjs";

const OPSEC = new URL("../../scripts/opsec.mjs", import.meta.url).href;
const kinds = (text: string, denylist: string[] = []) => opsecHits(text, denylist).map((h) => h.kind);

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
});
