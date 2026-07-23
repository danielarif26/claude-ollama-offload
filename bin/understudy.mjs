#!/usr/bin/env node
// npm entry point — thin dispatcher over the repo's own scripts, so the
// npx path and the git-clone path stay identical.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cmd = process.argv[2];

const run = (file) => {
  const r = spawnSync("bash", [join(root, file)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
};

switch (cmd) {
  case "install":
    run("install.sh");
    break;
  case "uninstall":
    run("uninstall.sh");
    break;
  case "savings": {
    const r = spawnSync("node", [join(root, "savings.mjs")], { stdio: "inherit" });
    process.exit(r.status ?? 1);
  }
  default:
    console.log(`Understudy — your local model rehearses the answer. Claude takes the bow.

Usage:
  npx claude-understudy install     register the hook (needs Node 18+, Ollama)
  npx claude-understudy savings     show what the rehearsals saved you
  npx claude-understudy uninstall   remove everything cleanly

Docs: https://github.com/danielarif26/understudy`);
    process.exit(cmd ? 1 : 0);
}
