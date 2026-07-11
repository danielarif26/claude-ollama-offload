#!/bin/bash
# Understudy installer — registers the hook in ~/.claude/settings.json and
# lets you choose which of your local models plays the understudy.
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
HOOK_DST="$HOME/.claude/hooks/understudy.cjs"
SETTINGS="$HOME/.claude/settings.json"

echo "Understudy installer"
echo

command -v node >/dev/null || { echo "✗ Node.js 18+ required — https://nodejs.org"; exit 1; }
command -v ollama >/dev/null || { echo "✗ Ollama required — https://ollama.com"; exit 1; }

if ! curl -s --max-time 3 http://localhost:11434/api/tags >/dev/null 2>&1; then
  echo "⚠ Ollama daemon not reachable. Start it (ollama serve) and re-run."
  exit 1
fi

# Let the user pick the understudy from their own models — any model works;
# smaller responds faster, larger drafts better. Your machine, your call.
echo "Your local models:"
MODELS=$(ollama list 2>/dev/null | tail -n +2 | awk '{print $1}' | grep -v ':cloud$' || true)
if [ -z "$MODELS" ]; then
  echo "✗ No models pulled yet. Pull any model you like (ollama pull <model>) and re-run."
  exit 1
fi
i=1
while IFS= read -r m; do echo "  $i) $m"; i=$((i+1)); done <<< "$MODELS"
echo
read -r -p "Pick the model to use as your understudy [1]: " CHOICE
CHOICE="${CHOICE:-1}"
MODEL=$(echo "$MODELS" | sed -n "${CHOICE}p")
[ -n "$MODEL" ] || { echo "✗ Invalid choice"; exit 1; }
echo "→ Understudy model: $MODEL"

mkdir -p "$HOME/.claude/hooks"
cp "$SRC/hooks/understudy.cjs" "$HOOK_DST"
cp "$SRC/savings.mjs" "$HOME/.claude/hooks/understudy-savings.mjs"
chmod +x "$HOOK_DST"
echo "✓ hook installed at $HOOK_DST"

[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
cp "$SETTINGS" "$SETTINGS.bak-understudy"

MODEL="$MODEL" node - "$SETTINGS" "$HOOK_DST" <<'EOF'
const fs = require('fs');
const [,, settingsPath, hookPath] = process.argv;
const model = process.env.MODEL;
const d = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
d.hooks = d.hooks || {};
d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit || [];
// Remove any previous Understudy registration, then add the fresh one.
d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit.filter(
  g => !(g.hooks || []).some(h => (h.command || '').includes('understudy.cjs'))
);
d.hooks.UserPromptSubmit.push({
  hooks: [{
    type: 'command',
    command: `UNDERSTUDY_MODEL='${model}' node ${hookPath}`,
    timeout: 15,
    statusMessage: 'Understudy rehearsing',
  }],
});
fs.writeFileSync(settingsPath, JSON.stringify(d, null, 2));
JSON.parse(fs.readFileSync(settingsPath, 'utf8')); // validate
console.log('✓ hook registered in ' + settingsPath);
EOF

echo
echo "Done. Open a new Claude Code session and try:"
echo '  summarize: <paste a long paragraph>'
echo
echo "Report:      node ~/.claude/hooks/understudy-savings.mjs"
echo "Pause:       export UNDERSTUDY=off"
echo "Uninstall:   ./uninstall.sh"
