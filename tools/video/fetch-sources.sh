#!/bin/bash
# Fetches the sources tenvideo is built from into <dir>: FFmpeg 8.0.3 (its H.264 and HEVC
# decoders and its scaler) and x264 of its stable branch.
#
#   fetch-sources.sh <dir>        then  build.sh <dir>/FFmpeg <dir>/x264 <out>
set -e
dir=${1:?dir}
mkdir -p "$dir"
fetch() {
    local path=$1 repository=$2 commit=$3
    if [ ! -d "$path/.git" ]; then
        mkdir -p "$path"
        git -C "$path" init -q
        git -C "$path" remote add origin "$repository"
    fi
    git -C "$path" fetch -q --depth 1 origin "$commit"
    git -C "$path" checkout -q FETCH_HEAD
    echo "$repository $(git -C "$path" rev-parse HEAD)"
}
fetch "$dir/FFmpeg" https://github.com/FFmpeg/FFmpeg.git 8ae0b34901ba60a802f183ee75a250a9fc3e09a5
fetch "$dir/x264" https://code.videolan.org/videolan/x264.git b35605ace3ddf7c1a5d67a2eb553f034aef41d55
