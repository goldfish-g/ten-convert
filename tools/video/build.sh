#!/bin/bash
# Builds the converter's video transcoder (tenvideo.mjs, tenvideo.wasm) into <out>, in the
# image of TombEngine/Tools/WebGL/Dockerfile (Emscripten). FFmpeg and x264 are built once
# into <build dir>/ext.
#
#   build.sh <FFmpeg source> <x264 source> <out> [build dir]
set -e
here=$(cd "$(dirname "$0")" && pwd)
ffmpeg=$(cd "${1:?FFmpeg source}" && pwd)
x264=$(cd "${2:?x264 source}" && pwd)
out=$(mkdir -p "${3:?out}" && cd "$3" && pwd)
build=$(mkdir -p "${4:-$out/build}" && cd "${4:-$out/build}" && pwd)
ext=$build/ext
cflags="-O3 -msimd128"
jobs=${JOBS:-4}

if [ ! -f "$ext/lib/libx264.a" ]; then
    rm -rf "$build/x264" && cp -r "$x264" "$build/x264" && cd "$build/x264"
    emconfigure ./configure --prefix="$ext" --host=i686-gnu --enable-static --disable-cli \
        --disable-asm --disable-thread --disable-opencl --disable-avs --disable-swscale \
        --disable-lavf --disable-ffms --disable-gpac --disable-lsmash \
        --bit-depth=8 --chroma-format=420 --extra-cflags="$cflags"
    emmake make -j "$jobs"
    emmake make install-lib-static
fi

if [ ! -f "$ext/lib/libavcodec.a" ]; then
    mkdir -p "$build/ffmpeg" && cd "$build/ffmpeg"
    emconfigure "$ffmpeg/configure" --prefix="$ext" \
        --enable-cross-compile --target-os=none --arch=x86_32 \
        --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
        --enable-static --disable-shared --disable-autodetect --disable-programs \
        --disable-doc --disable-network --disable-asm --disable-runtime-cpudetect \
        --disable-pthreads --disable-w32threads --disable-os2threads --disable-debug \
        --disable-stripping --disable-everything \
        --disable-avformat --disable-avdevice --disable-avfilter --disable-swresample \
        --enable-avcodec --enable-swscale --enable-decoder=h264 --enable-decoder=hevc \
        --extra-cflags="$cflags"
    emmake make -j "$jobs"
    emmake make install
fi

emcc $cflags -I"$ext/include" "$here/tenvideo.c" \
    "$ext/lib/libavcodec.a" "$ext/lib/libswscale.a" "$ext/lib/libavutil.a" "$ext/lib/libx264.a" \
    -o "$out/tenvideo.mjs" \
    -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=createTenVideo -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB \
    -sEXPORTED_FUNCTIONS=_malloc,_free \
    -sEXPORTED_RUNTIME_METHODS=HEAPU8
ls -la "$out/tenvideo.mjs" "$out/tenvideo.wasm"
