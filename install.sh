#!/bin/bash
# claude-ollama-offload installer
# Copies the hook to ~/.claude/hooks/ and registers it in ~/.claude/settings.json.
set -euo pipefail

HOOK_SRC="$(cd "$(dirname "$0")" && pwd)/hooks/local-offload.cjs"
HOOK_DST="$HOME/.claude/hooks/local-offload.cjs"
SETTINGS="$HOME/.claude/settings.json"
MODEL="${LOCAL_OFFLOAD_MODEL:-qwen3.5:4b}"

echo "claude-ollama-offload installer"
echo

command -v node >/dev/null || { echo "✗ node not found — install Node.js 18+ first"; exit 1; }
command -v ollama >/dev/null || { echo "✗ ollama not found — install from https://ollama.com first"; exit 1; }

if ! curl -s --max-time 3 http://localhost:11434/api/tags >/dev/null 2>&1; then
  echo "⚠ Ollama daemon not reachable — start it with: ollama serve"
fi

if ! ollama list 2>/dev/null | grep -q "^${MODEL%%:*}"; then
  echo "Model $MODEL not found locally."
  read -r -p "Pull it now? (~2.5GB) [y/N] " yn
  [[ "$yn" =~ ^[Yy] ]] && ollama pull "$MODEL"
fi

mkdir -p "$HOME/.claude/hooks"
cp "$HOOK_SRC" "$HOOK_DST"
chmod +x "$HOOK_DST"
echo "✓ hook copied to $HOOK_DST"

[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
cp "$SETTINGS" "$SETTINGS.bak-local-offload"

node - "$SETTINGS" "$HOOK_DST" <<'EOF'
const fs = require('fs');
const [,, settingsPath, hookPath] = process.argv;
const d = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
d.hooks = d.hooks || {};
d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit || [];
const cmd = `node ${hookPath}`;
const exists = d.hooks.UserPromptSubmit.some(g => (g.hooks || []).some(h => h.command === cmd));
if (!exists) {
  d.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command: cmd, timeout: 15, statusMessage: 'Checking local offload' }] });
  fs.writeFileSync(settingsPath, JSON.stringify(d, null, 2));
  console.log('✓ hook registered in ' + settingsPath);
} else {
  console.log('✓ hook already registered');
}
JSON.parse(fs.readFileSync(settingsPath, 'utf8')); // validate
EOF

echo
echo "Done. Restart Claude Code (or open a new session) and try:"
echo '  summarize: <paste a long paragraph here>'
echo
echo "Watch savings:   tail -f ~/.claude/local-offload.log"
echo "Kill-switch:     export LOCAL_OFFLOAD=off"
echo "Uninstall:       ./uninstall.sh"
