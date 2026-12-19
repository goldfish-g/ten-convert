# ten-convert

Converts TombEngine games of any version to play in the browser build of TombEngine
(one engine version, see `TombEngine/Tools/WebGL`). It runs in the browser, in a
worker, and in Node for testing against every TEN game on TRCustoms.

Written in TypeScript without syntax that needs compiling (Node runs it as it is). Its one
dependency is mediabunny (`npm install`), which reads and writes MP4 and Matroska.

## Games

`src/game.ts` (`convertGame`) takes a game's archive as the page's archive reader lists
it, files read only when asked (games reach two gigabytes), and gives the package:

- the game's root is the folder holding `Scripts/Gameflow.lua`;
- what only the Windows build or the editor uses is left out (`Bin/`, `Logs/`, exe, dll,
  pdb, compiled shaders), and archives inside the game, which are reported;
- the levels the game flow names must be of TombEngine 2.0, the format the web engine
  reads; levels of older versions make the game unplayable for now (their migration is
  to come), levels the game flow doesn't name stay in the package unchecked;
- the game's shader sources are ported and compiled (below) into
  `Shaders/WebGL.tenshaders`, or left out when they are stock;
- videos are made playable in every browser (below), when the package file is read;
- every other file goes into the package as it is, read from the archive when stored.

Of the 88 TEN games on TRCustoms, the 13 made with TombEngine 2.0 convert.

## Videos

Games ship videos of 1080p, 1440p, even 8K, some in HEVC, which most browsers can't
play, some in Matroska, which Safari can't. `src/video/index.ts` makes them H.264 in MP4
of at most 1280x720 (or 720x1280), the sound copied as it is (AAC or MP3; other sound
leaves the video as it is, reported):

- H.264 that is stored at that size or smaller, in MP4, is kept as it is; pixels that
  aren't square stay so, as players stretch them;
- the same in another container is written again as MP4 without decoding it;
- any other video is decoded, scaled to fit (square pixels) and encoded again.

Converted videos are named `.mp4`; the web engine finds `Intro.mkv` as `Intro.mp4`.

The browser's own codecs (WebCodecs) convert where they can: phones encode in hardware.
Where they can't (Firefox for Android has no WebCodecs; many browsers decode no HEVC;
some hardware takes no 8K) or fail, `tenvideo` (`tools/video`) does it in WebAssembly:
FFmpeg's H.264 and HEVC decoders and scaler, and x264, fetched only for a video that
needs it. Both give the same: browsers encode at a bitrate (no more than most of the
source's), x264 at a quality. One core of WebAssembly encodes some 20 frames of 720p a
second (x264 has no assembly there), the browser's codecs many times that.

Of the 116 videos of the 88 TEN games on TRCustoms, 32 are kept, 1 rewritten as MP4 and
83 encoded again.

## Shaders

Games ship the HLSL shaders of the TombEngine version they were made with. The web
engine's shaders read different constant buffers and inputs, so a game's own can't be
compiled for it. `src/shaders/port.ts` ports them instead:

- files TombEngine shipped (whitespace and comments aside) stay out: the engine's own
  shaders are used;
- files a builder edited are compared with the stock version they were made from, the
  closest of every version TombEngine had of that file under any of its names, and
  the edits are made again in the engine's version of the file, token by token: where
  the edited tokens and their neighbours are unchanged there, else where they occur
  once with a few tokens around them;
- an edit the engine's file already has is left as it is; an edit whose code
  TombEngine has rewritten since is reported as lost, and the engine's code stays;
- files of no shader TombEngine has (stray copies, other tools' shaders) are unused.

The ported files, with the engine's others, are then compiled into the manifest the web
engine loads (`Shaders/WebGL.tenshaders`) by `src/shaders/compile.ts`, which does in the
browser what the engine's build does with `TombEngine/Tools/WebGL/compile_shaders.py`
and DXC: the same rewrites, variants and manifest. Its compiler is `tenshaderc`
(`tools/shaderc`): glslang's HLSL front end, legalized by SPIRV-Tools as DXC does, and
SPIRV-Cross, built for WebAssembly. glslang packs constant buffers as Direct3D does;
tenshaderc lays them out again by std140, as GLSL ES needs, and reports both layouts.
For TombEngine's shaders the manifest's constant buffers, textures and inputs are those
of DXC's, line for line. A ported file that doesn't compile is left out (the engine's
file is used) and reported. Games without edits get no manifest: the engine's own
shaders do.

`src/shaders/index.ts` (`buildGameShaders`) does both.

`data/shader-history.json.gz` (280 KB) holds what porting needs: each shader file of the
engine, with every version of every name it had on any branch, and a hash of every
shader file TombEngine ever shipped.

## Building

    tools/make-shader-pack.sh                 data/shader-history.json.gz, from TombEngine
    tools/shaderc/fetch-sources.sh <dir>      glslang, SPIRV-Tools, SPIRV-Cross, pinned
    tools/shaderc/build.sh <dir>/glslang <dir>/SPIRV-Cross <out>
                                              tenshaderc.mjs and .wasm (Emscripten, in the
                                              image of TombEngine/Tools/WebGL/Dockerfile)
    tools/video/fetch-sources.sh <dir>        FFmpeg 8.0.3 and x264, pinned
    tools/video/build.sh <dir>/FFmpeg <dir>/x264 <out>
                                              tenvideo.mjs and .wasm (3.8 MB), likewise

## Tests

    node test/port-shaders.ts <game shader folders> <engine shader folder> <out> [game ...]
    node test/compile-shaders.ts <tenshaderc.mjs> <shader folder> <out manifest>
    node test/build-shaders.ts <tenshaderc.mjs> <game shader folders> <out> [game ...]
    node test/convert-video.ts <tenvideo.mjs> <video or archive.zip ...> [--plan] [--out <folder>]
    node test/convert-game.ts <tenshaderc.mjs> <tenvideo.mjs> <archive.zip> [out]
    node test/convert-corpus.ts <tenshaderc.mjs> <corpus folder> [level id ...]

port the shader folder of each game (one folder per game) and report each file and
edit; compile a folder; build each game's shaders and check their interface is the
engine's; convert videos, or say what each needs, reporting speed and size; convert a
game's archive, writing it as a game of the test platform (`ten-web`, `<out>/Engine`
and `<out>/web-files.json`); convert every archive of a folder, reporting one line a
game.

Node has no WebCodecs, so videos convert there in WebAssembly only. For the browser's
codecs, `test/browser/serve.ts` serves this folder to a browser (TypeScript stripped
of its types) and `test/browser/convert-video.html?video=<url>&...` converts videos
there and checks the browser plays each result (`&webcodecs=0`: WebAssembly only).
