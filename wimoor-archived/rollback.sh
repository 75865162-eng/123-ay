#!/usr/bin/env bash
# 回滚 P1 页面瘦身：把归档页面还原到 views
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
while IFS= read -r line; do
  case "$line" in \#*|"") continue;; esac
  src="$ROOT/wimoor-archived/views/$line"
  dst="$ROOT/wimoor/wimoor-ui/src/views/$line"
  [ -f "$src" ] || continue
  mkdir -p "$(dirname "$dst")"
  mv "$src" "$dst"
done < "$ROOT/wimoor-archived/ARCHIVED-PAGES.txt"
echo "restored $(grep -c -v '^#' "$ROOT/wimoor-archived/ARCHIVED-PAGES.txt" || true) pages"
