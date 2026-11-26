#!/bin/bash
# Builds the converter's shader compiler (tenshaderc.mjs, tenshaderc.wasm) into <out>, in the
# image of TombEngine/Tools/WebGL/Dockerfile (Emscripten).
#
#   build.sh <glslang source> <SPIRV-Cross source> <out> [build dir]
set -e
here=$(cd "$(dirname "$0")" && pwd)
glslang=$(cd "${1:?glslang source}" && pwd)
spirvcross=$(cd "${2:?SPIRV-Cross source}" && pwd)
out=${3:?out}
build=${4:-$out/build}
mkdir -p "$out"
if [ ! -f "$build/build.ninja" ]; then
    emcmake cmake -S "$here" -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release \
        -DGLSLANG_SOURCE="$glslang" -DSPIRV_CROSS_SOURCE="$spirvcross"
fi
cmake --build "$build" --target tenshaderc
cp "$build/tenshaderc.mjs" "$build/tenshaderc.wasm" "$out/"
ls -la "$out/tenshaderc.mjs" "$out/tenshaderc.wasm"
