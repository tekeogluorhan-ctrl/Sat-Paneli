#!/usr/bin/env bash
# Claude Code eklentileri (#96): `.claude/settings.json` eklentileri yalnız etkin işaretler, indirmez. Her klonda (ve temiz
# profilde) bir defa bu betik beş eklentiyi proje kapsamında kurar. Tekrar çalıştırmak zararsızdır. Sır veya anahtar istemez.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v claude >/dev/null || { echo "Claude Code (claude) bulunamadı; önce Claude Code'u kurun." >&2; exit 1; }
plugins=(pr-review-toolkit typescript-lsp frontend-design security-guidance cloudflare)
for p in "${plugins[@]}"; do claude plugin install "$p@anthropic-plugin-directory" --scope project; done
command -v typescript-language-server >/dev/null ||
  echo "Not: typescript-lsp için PATH'te typescript-language-server gerekir: npm install -g typescript-language-server typescript" >&2
# Doğrulama: beşi de "Scope: project" ve "enabled" olarak listelenmeli.
list=$(claude plugin list)
missing=0
for p in "${plugins[@]}"; do
  grep -q "> $p@anthropic-plugin-directory" <<<"$list" || { echo "Listelenmedi: $p" >&2; missing=1; }
done
[ "$missing" = 0 ] && echo "Beş eklenti proje kapsamında kurulu ve etkin." || exit 1
