import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { piTargets } from "./coding-agent-benchmark.mjs";

function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-targets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args, input) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", input }).trim();
  git(["init", "-q", "--object-format=sha1"]);
  const tree = git(["mktree"], "");
  const person = "Test <test@example.com> 1700000000 +0000";
  const commit = message => `tree ${tree}\nauthor ${person}\ncommitter ${person}\n\n${message}\n`;
  const save = body => git(["hash-object", "-t", "commit", "-w", "--stdin"], body);
  return { dir, git, commit, save, targets: piVersions => piTargets({ piVersions }, dir) };
}

test("piVersions keeps the declared order and expands short commit labels without changing tag or checkout labels", t => {
  const { git, dir, commit, save, targets } = repository(t);
  const a = save(commit("one")), b = save(commit("two"));
  git(["update-ref", "HEAD", b]);
  git(["tag", "v1.0.0", a]);
  git(["tag", "v2.0.0", b]);
  mkdirSync(join(dir, "packages/coding-agent"), { recursive: true });
  writeFileSync(join(dir, "packages/coding-agent/package.json"), '{"version":"2.0.0"}');
  const local = `v2.0.0-${b.slice(0, 9)}`;
  assert.deepEqual(targets(), [{ label: local, piVersion: local, piRevision: b, piRoot: dir }]);
  const tag = (label, piRevision) => ({ label, piVersion: label, piRevision });
  assert.deepEqual(targets(["v2.0.0", "v1.0.0"]), [tag("v2.0.0", b), tag("v1.0.0", a)]);
  assert.deepEqual(targets([b.slice(0, 9), a]), [tag(b, b), tag(a, a)]);
  assert.deepEqual(targets(["v1.0.0", b.toUpperCase()]), [tag("v1.0.0", a), tag(b, b)]);
  assert.deepEqual(targets([b, "v1.0.0"]), [tag(b, b), tag("v1.0.0", a)]);
  for (const invalid of [[], "main", ["HEAD"], ["v1.0.0-rc"], ["abc"], ["-option"], [1234]]) {
    assert.throws(() => targets(invalid), /piVersions/);
  }
  assert.throws(() => targets([a, a.slice(0, 12)]), /Duplicate/);
});

test("only missing full SHAs are fetched and unavailable commits have PR and fork recovery instructions", t => {
  const origin = repository(t);
  const { targets, git } = repository(t);
  git(["remote", "add", "origin", origin.dir]);
  const head = origin.save(origin.commit("PR head"));
  origin.git(["update-ref", "HEAD", head]);
  assert.throws(() => targets([head.slice(0, 10)]), /Unknown commit .*full SHA/);
  assert.equal(targets([head])[0].piRevision, head);
  assert.equal(targets([head.slice(0, 10)])[0].label, head);
  const unknown = "a".repeat(40);
  assert.throws(() => targets([unknown]), new RegExp(`${unknown}.*refs/pull/<number>/head.*<fork-url> <branch>`));
});

test("ambiguous local commit prefixes are rejected before building", t => {
  const { save, commit, targets } = repository(t);
  // Find a four-hex-digit collision in memory; only write the two matching commits.
  const prefixes = new Map();
  for (let i = 0; ; i++) {
    const body = commit(i);
    const prefix = createHash("sha1").update(`commit ${body.length}\0${body}`).digest("hex").slice(0, 4);
    if (prefixes.has(prefix)) {
      save(prefixes.get(prefix));
      save(body);
      assert.throws(() => targets([prefix]), /Ambiguous commit/);
      return;
    }
    prefixes.set(prefix, body);
  }
});
