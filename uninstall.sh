#!/bin/bash
# claude-ollama-offload uninstaller — removes the hook registration and file.
set -euo pipefail
SETTINGS="$HOME/.claude/settings.json"
HOOK_DST="$HOME/.claude/hooks/local-offload.cjs"

if [ -f "$SETTINGS" ]; then
  node - "$SETTINGS" "$HOOK_DST" <<'EOF'
const fs = require('fs');
const [,, settingsPath, hookPath] = process.argv;
const d = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
const cmd = `node ${hookPath}`;
if (d.hooks && d.hooks.UserPromptSubmit) {
  d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit.filter(g => !(g.hooks || []).some(h => h.command === cmd));
  if (d.hooks.UserPromptSubmit.length === 0) delete d.hooks.UserPromptSubmit;
  fs.writeFileSync(settingsPath, JSON.stringify(d, null, 2));
  console.log('✓ hook unregistered');
}
EOF
fi
rm -f "$HOOK_DST"
echo "✓ hook file removed"
echo "Log kept at ~/.claude/local-offload.log — delete it yourself if you want."
