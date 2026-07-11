#!/bin/bash
# Understudy uninstaller — removes the hook file and its registration.
set -euo pipefail
SETTINGS="$HOME/.claude/settings.json"

if [ -f "$SETTINGS" ]; then
  node - "$SETTINGS" <<'EOF'
const fs = require('fs');
const [,, settingsPath] = process.argv;
const d = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
if (d.hooks && d.hooks.UserPromptSubmit) {
  d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit.filter(
    g => !(g.hooks || []).some(h => (h.command || '').includes('understudy.cjs'))
  );
  if (d.hooks.UserPromptSubmit.length === 0) delete d.hooks.UserPromptSubmit;
  fs.writeFileSync(settingsPath, JSON.stringify(d, null, 2));
  console.log('✓ hook unregistered');
}
EOF
fi
rm -f "$HOME/.claude/hooks/understudy.cjs" "$HOME/.claude/hooks/understudy-savings.mjs"
echo "✓ files removed"
echo "Activity log kept at ~/.claude/understudy.log — delete it if you wish."
