#!/usr/bin/env bash
# Claude Code eklentileri (#96): `.claude/settings.json` eklentileri yalnız etkin işaretler, indirmez. Her klonda (ve temiz
# profilde) bir defa bu betik beş eklentiyi proje kapsamında kurar ve yapılandırılmış listeyle (`claude plugin list --json`)
# her eklentinin aynı kayıtta proje kapsamında ve etkin olduğunu doğrular. Tekrar çalıştırmak zararsızdır. Sır istemez.
# CLAUDE_BIN yalnız testler içindir (sahte CLI).
set -euo pipefail
cd "$(dirname "$0")/.."
claude="${CLAUDE_BIN:-claude}"
command -v "$claude" >/dev/null || { echo "Claude Code (claude) bulunamadı; önce Claude Code'u kurun." >&2; exit 1; }
for p in pr-review-toolkit typescript-lsp frontend-design security-guidance cloudflare; do
  "$claude" plugin install "$p@anthropic-plugin-directory" --scope project
done
command -v typescript-language-server >/dev/null ||
  echo "Not: typescript-lsp için PATH'te typescript-language-server gerekir: npm install -g typescript-language-server typescript" >&2
"$claude" plugin list --json | node scripts/claude-plugins-check.mjs "$PWD"
