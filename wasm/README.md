# The compiled parts

Both are made by the scripts in `tools/`, from the sources named here and nothing else.

| File | What it does | Made from | Licence |
|---|---|---|---|
| `tenvideo` | Converts videos the browser cannot | `tools/video/tenvideo.c` | GPL-3.0 |
| | | [FFmpeg](https://github.com/FFmpeg/FFmpeg) 8.0.3, `8ae0b34901ba60a802f183ee75a250a9fc3e09a5`: its H.264 and HEVC decoders and its scaler | [LGPL-2.1 or later](licenses/FFmpeg.txt) |
| | | [x264](https://code.videolan.org/videolan/x264), `b35605ace3ddf7c1a5d67a2eb553f034aef41d55` | [GPL-2.0 or later](licenses/x264.txt) |
| `tenshaderc` | Compiles shaders | `tools/shaderc/tenshaderc.cpp` | GPL-3.0 |
| | | [glslang](https://github.com/KhronosGroup/glslang) 15.1.0, `1062752a891c95b2bfeed9e356562d88f9df84ac` | [BSD and others](licenses/glslang.txt) |
| | | [SPIRV-Tools](https://github.com/KhronosGroup/SPIRV-Tools), `4d2f0b40bfe290dea6c6904dafdf7fd8328ba346` | [Apache-2.0](licenses/SPIRV-Tools.txt) |
| | | [SPIRV-Headers](https://github.com/KhronosGroup/SPIRV-Headers), `3f17b2af6784bfa2c5aa5dbb8e0e74a607dd8b3b` | [MIT and others](licenses/SPIRV-Headers.txt) |
| | | [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross), `f11ba9f0b21ba8fc15153d50a2a1ae31ab1cf8f7` | [Apache-2.0](licenses/SPIRV-Cross.txt) |

None of these sources is changed. `fetch-sources.sh` fetches exactly these commits, and
`build.sh` holds every option they are built with.

## Building them

With Emscripten 6.0.13, CMake and Ninja, as in the image of the web build
([Tools/WebGL/Dockerfile](https://github.com/goldfish-g/TombEngine/blob/feature/webgl/Tools/WebGL/Dockerfile)):

    tools/video/fetch-sources.sh build/sources
    tools/video/build.sh build/sources/FFmpeg build/sources/x264 build/tenvideo

    tools/shaderc/fetch-sources.sh build/sources
    tools/shaderc/build.sh build/sources/glslang build/sources/SPIRV-Cross build/tenshaderc

Then copy the `.mjs` and `.wasm` files here, and raise the `version` in `package.json`.
