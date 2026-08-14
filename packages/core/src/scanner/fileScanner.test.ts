import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { execFileSync } from "node:child_process";
import { scanFileSystem } from "./fileScanner";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "orphic-scanner-test-"));
}

function git(cwd: string, args: string[]) {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

test("in a git repo, .gitignore'd files/dirs are excluded even though they're on disk", () => {
  const repoRoot = makeTempDir();
  try {
    git(repoRoot, ["init", "-q"]);
    git(repoRoot, ["config", "user.email", "test@example.com"]);
    git(repoRoot, ["config", "user.name", "Test"]);

    fs.writeFileSync(path.join(repoRoot, ".gitignore"), "venv/\n*.log\n");
    fs.writeFileSync(path.join(repoRoot, "app.py"), "print('hi')\n");
    fs.mkdirSync(path.join(repoRoot, "venv", "lib"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, "venv", "lib", "site.py"), "# vendored\n");
    fs.writeFileSync(path.join(repoRoot, "debug.log"), "noisy\n");

    git(repoRoot, ["add", ".gitignore", "app.py"]);
    git(repoRoot, ["commit", "-q", "-m", "init"]);

    const { files } = scanFileSystem(repoRoot);
    const paths = files.map((f) => f.path).sort();

    assert.deepEqual(paths, [".gitignore", "app.py"]);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test("in a git repo, untracked-but-not-ignored files are still included", () => {
  const repoRoot = makeTempDir();
  try {
    git(repoRoot, ["init", "-q"]);
    git(repoRoot, ["config", "user.email", "test@example.com"]);
    git(repoRoot, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoRoot, "tracked.js"), "module.exports = 1;\n");
    git(repoRoot, ["add", "tracked.js"]);
    git(repoRoot, ["commit", "-q", "-m", "init"]);

    fs.writeFileSync(path.join(repoRoot, "new-untracked.js"), "module.exports = 2;\n");

    const { files } = scanFileSystem(repoRoot);
    const paths = files.map((f) => f.path).sort();

    assert.deepEqual(paths, ["new-untracked.js", "tracked.js"]);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

test("in a plain (non-git) folder, falls back to a full filesystem walk", () => {
  const repoRoot = makeTempDir();
  try {
    fs.writeFileSync(path.join(repoRoot, "a.js"), "module.exports = 1;\n");
    fs.mkdirSync(path.join(repoRoot, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, "node_modules", "pkg.js"), "module.exports = 2;\n");

    const { files } = scanFileSystem(repoRoot);
    const paths = files.map((f) => f.path).sort();

    // node_modules is still excluded via the hardcoded convention list,
    // even without git to consult a .gitignore.
    assert.deepEqual(paths, ["a.js"]);
  } finally {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});
