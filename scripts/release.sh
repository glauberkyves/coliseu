#!/usr/bin/env bash
# Publica uma versão do Coliseu: ./scripts/release.sh 0.2.0
# Ajusta a versão (package.json, tauri.conf.json, Cargo.toml), cria a tag v0.2.0
# com os commits desde a versão anterior como notas e envia. O GitHub Actions
# (.github/workflows/release.yml) compila e publica no Releases, e os apps
# instalados por pacote oferecem a atualização. Ver docs/UPDATE_SPEC.md.
set -euo pipefail
v="${1:-}"
[[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "uso: scripts/release.sh 0.2.0"; exit 1; }
cd "$(dirname "$0")/.."
[ "$(git branch --show-current)" = main ] || { echo "rode no ramo main"; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "há mudanças não commitadas"; exit 1; }
git rev-parse -q --verify "refs/tags/v$v" >/dev/null && { echo "a tag v$v já existe"; exit 1; }
git pull --ff-only

prev=$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)
notes=$(git log --no-merges --format='- %s' ${prev:+$prev..}HEAD | grep -v '^- Versão [0-9]' | head -40 || true)

sed -i "0,/\"version\": \"[^\"]*\"/s//\"version\": \"$v\"/" package.json src-tauri/tauri.conf.json
sed -i "0,/^version = \"[^\"]*\"/s//version = \"$v\"/" src-tauri/Cargo.toml
(cd src-tauri && cargo update -p coliseu --offline -q)

git commit -qam "Versão $v"
git tag -a "v$v" -m "Coliseu $v" -m "${notes:-- Ajustes}"
git push origin main "v$v"
echo "Versão $v enviada. Acompanhe o build em Actions no GitHub."
