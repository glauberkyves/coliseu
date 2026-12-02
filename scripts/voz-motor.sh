#!/usr/bin/env bash
# Monta o pacote do motor de voz (docs/AO_VIVO_SPEC.md): o programa do Piper
# compilado do código oficial, mais o onnxruntime e os dados do espeak-ng.
# O Coliseu baixa este pacote ao ligar a voz e chama o Piper como programa
# à parte (Piper e espeak-ng são GPL-3; o Coliseu é MIT e não liga com eles).
#
# Uso: scripts/voz-motor.sh <pasta de trabalho>
# Saída: <pasta>/coliseu-voz-motor-linux-x86_64.tar.gz (+ o SHA-256 no fim) e
#        <pasta>/coliseu-voz-motor-fontes.tar.gz (o código do Piper e do
#        espeak-ng usado na compilação, publicado junto pela GPL).
set -euo pipefail

PIPER_TAG=v1.8.0
PIPER_COMMIT=639388b6317fc4731e91d53da42aea68fd4166ff
ORT_VERSAO=1.22.0
# Pacote NuGet oficial da Microsoft (o link das releases do GitHub não existe mais).
ORT_URL="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${ORT_VERSAO}/microsoft.ml.onnxruntime.${ORT_VERSAO}.nupkg"
ORT_SHA256=d571e63a2329baacb713f441e65ad75284de354db6e1ac435fe4bebbb417986a
NOME=coliseu-voz-motor-linux-x86_64

[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || { echo "só Linux x86_64 por enquanto" >&2; exit 1; }
W=$(realpath -m "${1:?pasta de trabalho}")
mkdir -p "$W"
cd "$W"

# 1. Código do Piper, conferindo o commit da tag.
if [ ! -d piper-src ]; then
  git clone -q --depth 1 --branch "$PIPER_TAG" https://github.com/OHF-Voice/piper1-gpl.git piper-src
fi
[ "$(git -C piper-src rev-parse HEAD)" = "$PIPER_COMMIT" ] || { echo "commit do Piper diferente do esperado" >&2; exit 1; }

# 2. onnxruntime (cabeçalhos + .so de Linux x64), conferindo o SHA-256.
if [ ! -f ort/lib/libonnxruntime.so ]; then
  curl -sSLf -o ort.nupkg "$ORT_URL"
  echo "$ORT_SHA256  ort.nupkg" | sha256sum -c --quiet
  rm -rf ort && mkdir -p ort/include ort/lib ort/licencas
  python3 -I - ort.nupkg <<'PY'
import os, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
for n in z.namelist():
    b = os.path.basename(n)
    if n.startswith("build/native/include/") and n.endswith(".h"):
        open(f"ort/include/{b}", "wb").write(z.read(n))
    elif n.startswith("runtimes/linux-x64/native/") and b.endswith(".so"):
        open(f"ort/lib/{b}", "wb").write(z.read(n))
    elif n in ("LICENSE", "ThirdPartyNotices.txt"):
        open(f"ort/licencas/{b}", "wb").write(z.read(n))
PY
fi

# 3. Compila (o espeak-ng vem fixo num commit pelo próprio CMake do Piper).
cd piper-src/libpiper
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DONNXRUNTIME_DIR="$W/ort" -DCMAKE_INSTALL_PREFIX="$PWD/install" >/dev/null
cmake --build build >/dev/null
cmake --install build >/dev/null
I=$PWD/install
cd "$W"

# 4. Pacote: bin/ lib/ share/espeak-ng-data + licenças e de onde veio o código.
P=$W/pacote/$NOME
rm -rf "$W/pacote" && mkdir -p "$P/bin" "$P/lib" "$P/share" "$P/licencas"
cp "$I/bin/piper_exe" "$P/bin/"
cp "$I/lib/libpiper.so" "$P/lib/"
# O piper procura pelo soname (libonnxruntime.so.1); o NuGet só traz o .so.
cp "$W/ort/lib/libonnxruntime.so" "$P/lib/libonnxruntime.so.1"
cp -r "$I/share/espeak-ng-data" "$P/share/"
cp piper-src/COPYING "$P/licencas/Piper-e-espeak-ng-GPL-3.0.txt"
cp "$W/ort/licencas/LICENSE" "$P/licencas/onnxruntime-MIT.txt"
cp "$W/ort/licencas/ThirdPartyNotices.txt" "$P/licencas/onnxruntime-ThirdPartyNotices.txt"
cat > "$P/FONTE.txt" <<EOF
Motor de voz do Coliseu — programa à parte, chamado pelo Coliseu por fora.

Piper ${PIPER_TAG} (GPL-3.0-or-later)
  código: https://github.com/OHF-Voice/piper1-gpl/tree/${PIPER_COMMIT}
  compilado de libpiper/ sem mudanças.
espeak-ng (GPL-3.0-or-later), commit fixado no libpiper/CMakeLists.txt acima:
  https://github.com/espeak-ng/espeak-ng
onnxruntime ${ORT_VERSAO} (MIT), pacote NuGet Microsoft.ML.OnnxRuntime:
  ${ORT_URL}
Como montar este pacote: scripts/voz-motor.sh no repositório do Coliseu.
EOF

# tar reproduzível (mesma ordem, dono e data).
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00Z' \
  -C "$P" -czf "$W/$NOME.tar.gz" .

# Código-fonte correspondente (GPL-3): Piper e espeak-ng exatamente como compilados.
ESPEAK_SRC=piper-src/libpiper/build/espeak_ng/src/espeak_ng_external
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00Z' \
  --exclude=.git -czf "$W/coliseu-voz-motor-fontes.tar.gz" \
  --transform 's|^piper-src/libpiper/build/espeak_ng/src/espeak_ng_external|espeak-ng|;s|^piper-src|piper|' \
  --exclude='piper-src/libpiper/build/espeak_ng/src/espeak_ng_external-build' \
  piper-src/COPYING piper-src/libpiper/CMakeLists.txt piper-src/libpiper/include piper-src/libpiper/src "$ESPEAK_SRC"
sha256sum "$W/$NOME.tar.gz"
