#!/bin/bash
# Fetches the sources tenshaderc is built from into <dir>: glslang 15.1.0 with the
# SPIRV-Tools and SPIRV-Headers its known_good.json names (in glslang/External), and
# SPIRV-Cross of the Vulkan SDK 1.4.363.0, as TombEngine/Tools/WebGL/Dockerfile.
#
#   fetch-sources.sh <dir>        then  build.sh <dir>/glslang <dir>/SPIRV-Cross <out>
set -e
dir=${1:?dir}
mkdir -p "$dir"
fetch() {
    local path=$1 repository=$2 commit=$3
    if [ ! -d "$path/.git" ]; then
        mkdir -p "$path"
        git -C "$path" init -q
        git -C "$path" remote add origin "https://github.com/$repository.git"
    fi
    git -C "$path" fetch -q --depth 1 origin "$commit"
    git -C "$path" checkout -q FETCH_HEAD
    echo "$repository $(git -C "$path" rev-parse HEAD)"
}
fetch "$dir/glslang" KhronosGroup/glslang 1062752a891c95b2bfeed9e356562d88f9df84ac
fetch "$dir/glslang/External/spirv-tools" KhronosGroup/SPIRV-Tools 4d2f0b40bfe290dea6c6904dafdf7fd8328ba346
fetch "$dir/glslang/External/spirv-tools/external/spirv-headers" KhronosGroup/SPIRV-Headers 3f17b2af6784bfa2c5aa5dbb8e0e74a607dd8b3b
fetch "$dir/SPIRV-Cross" KhronosGroup/SPIRV-Cross f11ba9f0b21ba8fc15153d50a2a1ae31ab1cf8f7
