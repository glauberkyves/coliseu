#!/usr/bin/env bash
# Monta o pacote do motor de voz (docs/AO_VIVO_SPEC.md): o programa do Piper
# (falar) e o parakeet-cli do whisper.cpp (ouvir), compilados do código oficial,
# mais o onnxruntime e os dados do espeak-ng. O Coliseu baixa este pacote ao
# ligar a voz e chama os programas por fora (Piper e espeak-ng são GPL-3; o
# Coliseu é MIT e não liga com eles).
#
# Uso: scripts/voz-motor.sh <pasta de trabalho>
# Saída: <pasta>/coliseu-voz-motor-linux-x86_64.tar.gz (+ o SHA-256 no fim) e
#        <pasta>/coliseu-voz-motor-fontes.tar.gz (o código do Piper e do
#        espeak-ng usado na compilação, publicado junto pela GPL).
set -euo pipefail

# Piper 1.8 + as correções de novembro/2026 (ainda sem versão nova): a 1.8.0
# lê as vozes novas (com "vowel_clusters": eɪ, aɪ, oʊ…) caractere por caractere
# e pronuncia diferente da referência em Python. Commit fixo do main:
PIPER_COMMIT=de58f1d636f8b4f9cc839f67a34e45f45b6e7fa7
# whisper.cpp v1.9.6 (MIT): o parakeet-cli reconhece a fala (modelo Parakeet TDT
# 0.6B v3, baixado à parte). Commit do tag, conferido.
WHISPER_TAG=v1.9.6
WHISPER_COMMIT=96ec4d9823e9d0211944172da35f9f29134af990
# Versão do pacote: o Coliseu baixa de novo quando a dele for mais nova.
VERSAO=2
ORT_VERSAO=1.22.0
# Pacote NuGet oficial da Microsoft (o link das releases do GitHub não existe mais).
ORT_URL="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${ORT_VERSAO}/microsoft.ml.onnxruntime.${ORT_VERSAO}.nupkg"
ORT_SHA256=d571e63a2329baacb713f441e65ad75284de354db6e1ac435fe4bebbb417986a
NOME=coliseu-voz-motor-linux-x86_64

[ "$(uname -s)-$(uname -m)" = "Linux-x86_64" ] || { echo "só Linux x86_64 por enquanto" >&2; exit 1; }
W=$(realpath -m "${1:?pasta de trabalho}")
mkdir -p "$W"
cd "$W"

# 1. Código do Piper, no commit fixo.
if [ "$(git -C piper-src rev-parse HEAD 2>/dev/null)" != "$PIPER_COMMIT" ]; then
  rm -rf piper-src && mkdir piper-src
  git -C piper-src init -q
  git -C piper-src fetch -q --depth 1 https://github.com/OHF-Voice/piper1-gpl.git "$PIPER_COMMIT"
  git -C piper-src checkout -q FETCH_HEAD
fi
[ "$(git -C piper-src rev-parse HEAD)" = "$PIPER_COMMIT" ] || { echo "commit do Piper diferente do esperado" >&2; exit 1; }

# 1b. espeak-ng: o mesmo commit que o Piper em Python usa (a referência das
# vozes). O libpiper ainda aponta para um de 2025, que pronuncia diferente
# ("dʒy" em vez de "dʒɪ", "ə" a mais), e a voz sai bem diferente.
ESPEAK_ANTIGO=212928b394a96e8fd2096616bfd54e17845c48f6
ESPEAK_COMMIT=724808c5a83f9ef95fdd0db886ba7ba537ff224a
grep -q "$ESPEAK_COMMIT" piper-src/CMakeLists.txt || { echo "o Piper em Python mudou de espeak-ng: revise" >&2; exit 1; }
sed -i "s/$ESPEAK_ANTIGO/$ESPEAK_COMMIT/" piper-src/libpiper/CMakeLists.txt
grep -q "$ESPEAK_COMMIT" piper-src/libpiper/CMakeLists.txt || { echo "não deu para trocar o espeak-ng do libpiper" >&2; exit 1; }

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

# 3b. whisper.cpp: portátil (escolhe a variante do processador ao rodar).
if [ "$(git -C whisper-src rev-parse HEAD 2>/dev/null)" != "$WHISPER_COMMIT" ]; then
  rm -rf whisper-src && mkdir whisper-src
  git -C whisper-src init -q
  git -C whisper-src fetch -q --depth 1 https://github.com/ggml-org/whisper.cpp.git "$WHISPER_COMMIT"
  git -C whisper-src checkout -q FETCH_HEAD
fi
[ "$(git -C whisper-src rev-parse HEAD)" = "$WHISPER_COMMIT" ] || { echo "commit do whisper.cpp diferente do esperado" >&2; exit 1; }
(cd whisper-src && cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON \
  -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DCMAKE_INSTALL_PREFIX="$PWD/install" >/dev/null \
  && cmake --build build >/dev/null && cmake --install build >/dev/null)
WI=$W/whisper-src/install

# 4. Pacote: bin/ lib/ share/espeak-ng-data + licenças e de onde veio o código.
P=$W/pacote/$NOME
rm -rf "$W/pacote" && mkdir -p "$P/bin" "$P/lib" "$P/share" "$P/licencas"
cp "$I/bin/piper_exe" "$P/bin/"
# parakeet-cli + as variantes de CPU do ggml (ficam ao lado do programa, onde ele as procura).
cp "$WI/bin/parakeet-cli" "$WI"/bin/libggml-cpu-*.so "$P/bin/"
cp -P "$WI"/lib/libparakeet.so* "$WI"/lib/libggml.so* "$WI"/lib/libggml-base.so* "$P/lib/"
cp whisper-src/LICENSE "$P/licencas/whisper.cpp-MIT.txt"
echo "$VERSAO" > "$P/VERSAO"
cp "$I/lib/libpiper.so" "$P/lib/"
# O piper procura pelo soname (libonnxruntime.so.1); o NuGet só traz o .so.
cp "$W/ort/lib/libonnxruntime.so" "$P/lib/libonnxruntime.so.1"
cp -r "$I/share/espeak-ng-data" "$P/share/"
cp piper-src/COPYING "$P/licencas/Piper-e-espeak-ng-GPL-3.0.txt"
cp "$W/ort/licencas/LICENSE" "$P/licencas/onnxruntime-MIT.txt"
cp "$W/ort/licencas/ThirdPartyNotices.txt" "$P/licencas/onnxruntime-ThirdPartyNotices.txt"
cat > "$P/FONTE.txt" <<EOF
Motor de voz do Coliseu — programa à parte, chamado pelo Coliseu por fora.

Piper 1.8 + correções do main (GPL-3.0-or-later)
  código: https://github.com/OHF-Voice/piper1-gpl/tree/${PIPER_COMMIT}
  compilado de libpiper/ sem mudanças.
espeak-ng (GPL-3.0-or-later), commit ${ESPEAK_COMMIT} (o mesmo do Piper em Python;
  o libpiper/CMakeLists.txt foi trocado para ele):
  https://github.com/espeak-ng/espeak-ng/tree/${ESPEAK_COMMIT}
onnxruntime ${ORT_VERSAO} (MIT), pacote NuGet Microsoft.ML.OnnxRuntime:
  ${ORT_URL}
whisper.cpp ${WHISPER_TAG} (MIT): parakeet-cli e as bibliotecas do ggml
  código: https://github.com/ggml-org/whisper.cpp/tree/${WHISPER_COMMIT}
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
