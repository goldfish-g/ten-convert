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
  reads, or of 1.0.2 to 1.11, which are migrated (below) when the package file is read;
  older ones make the game unplayable, levels the game flow doesn't name stay in the
  package unchecked;
- with migrated levels, the scripts' code gets 2.0's names for values TombEngine renamed
  since the game's version without keeping the old names (`ObjID.CROSSHAIR` is
  `ObjID.CROSSHAIR_GRAPHICS`), and `Scripts/Settings.lua` gets settings it added since,
  set as that version played, and for 1.5 and earlier `Scripts/Gameflow.lua` gets
  `Flow.Animations` and `Flow.SetAnimations`, which 1.6 made settings, and the like (`src/scripts.ts`);
- games before 2.0 also get, there, the texts of the menus they lack, whose names the menus
  would show: the game's own under the name 1.0 and 1.1 had for it, else the engine's
  (`src/menu-texts.ts`). A game's own texts stay as they are, but for the days up to 1.5 had
  before the hours of a save's time, which are written out as 00;
- the game's shader sources are ported and compiled (below) into
  `Shaders/WebGL.tenshaders`, or left out when they are stock;
- videos are made playable in every browser (below), when the package file is read;
- every other file goes into the package as it is, read from the archive when stored.

All 88 TEN games on TRCustoms convert: 13 made with TombEngine 2.0, 28 with 1.11, 12 with
1.10, 10 with 1.9, 3 with 1.8, 5 with 1.7 and 17 with 1.0.0 to 1.5. One of these, Arms Race
(3457), plays in a TombEngine 1.0.0 its author, JesseG (wolfcheese), changed: its weapons
stop time, freeze water, teleport Lara and lower her gravity. What its level uses of that is
in the web engine (`Game/ArmsRace` in TombEngine), adapted from
<https://github.com/wolfcheese/ArmsRace>, published there in 2022 without a licence file and
used here with credit. Only this game switches it on, by a call the converter writes into its
`Scripts/Gameflow.lua`.

## Levels

`src/level` rewrites a level of TombEngine 1.0.0 to 1.11 in the layout of 2.0, one version
after the other (`from-1.5.ts` to `from-1.11.ts`), walking its blocks as each version's
loader read them (`Specific/level.cpp` at that version's tag or release commit) and
checking each walk ends where its block does. What a later version reads and an earlier one
had no equivalent of is set as the earlier one played: keyframes become every frame as 1.11
blended them, no blending or root motion, motion curves that are straight lines, the
material properties Tomb Editor 2.0 gives by default (glow at full strength), and so on
(each file says what and why). The first block (textures, sounds) is copied as it is from
1.10 on.

2.0's shaders double every color, which earlier ones drew as it was, so Tomb Editor 2.0
writes a level's colors halved. So does the migration, in its last step (`from-1.11.ts`),
which every older level goes through once: rooms' vertex colors, ambient light and lights,
and the colors of statics and moveables, as Tomb Editor does, and no others.

Levels for 1.0 also have empty places in the picture of their rooms' normal maps, where a
texture has none; Tomb Editor writes the flat normal there since 1.1, and so does the
migration (`normal-maps.ts`). The engine's ambient occlusion would take the empty places for
walls and floors leaning into themselves, and draw them half as bright. Games made before 1.4,
which brought ambient occlusion, have it off (`src/scripts.ts`).

A level says the version of Tomb Editor that made it, which the engine's matches from 1.8
on: levels for TombEngine 1.6 and 1.7 have 1.8's layout, those for 1.0.0 to 1.5 say 1.5 to
1.7 and are one zlib stream with their sections in another order, which `from-1.5.ts`
splits into 1.6's three blocks, in the layout of 1.0.0, 1.0.1 to 1.0.5, 1.0.6, 1.0.7 to 1.2
or 1.3 to 1.5, whichever walks to the end. Pathfinding zones of levels made before 1.11 get
the amphibious group 1.11 inserted (`from-1.11.ts`), else 2.0 would read their human zones
as amphibious ones and their flyer zones as human ones. Rooms without a second (flipped)
state get the flip number -1, which Tomb Editor wrote from 1.6.4 on; with the 0 of the levels
before, 2.0 would take them for rooms that are off, where Lara touches nothing. Large and giant
buttons on walls (OCB 3 and 4) of levels made before 1.0.7 get their states at rest and pressed
swapped: 1.0.7 turned round in which of the two they can be pushed. All the
corpus' levels for TombEngine 1.0.0 to 1.11 migrate.

A level in the container of 1.10 is read in the layout its version says, else in the others
that container held: some levels say 1.11 with 1.10's layout, and one was made with a test
build of 1.11, which had 1.11's animations and still 1.10's flyby cameras.

## Videos

Games ship videos of 1080p, 1440p, even 8K, some in HEVC, which most browsers can't
play, some in Matroska, which Safari can't. `src/video/index.ts` makes them H.264 in MP4
of at most 1280x720 (or 720x1280), the sound copied as it is (AAC or MP3; other sound
leaves the video as it is, reported):

- H.264 that is stored at that size or smaller, in MP4, is kept as it is;
- the same in another container is written again as MP4 without decoding it;
- any other video is decoded, scaled to fit and encoded again;
- so is one whose pixels aren't square, at the size it is stored: browsers would stretch it
  (1280x720 to 1920x720 in five videos of 3913), and the Windows engine doesn't.

Converted videos are named `.mp4`; the web engine finds `Intro.mkv` as `Intro.mp4`.

The browser's own codecs (WebCodecs) convert where they can: phones encode in hardware.
Where they can't (Firefox for Android has no WebCodecs; many browsers decode no HEVC;
some hardware takes no 8K) or fail, `tenvideo` (`tools/video`) does it in WebAssembly:
FFmpeg's H.264 and HEVC decoders and scaler, and x264, fetched only for a video that
needs it. Both give the same: browsers encode at a bitrate (no more than most of the
source's), x264 at a quality. One core of WebAssembly encodes some 20 frames of 720p a
second (x264 has no assembly there), the browser's codecs many times that.

Of the 116 videos of the 88 TEN games on TRCustoms, 27 are kept, 1 rewritten as MP4 and
88 encoded again.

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

`data/shader-history.json.gz` (300 KB) holds what porting needs: each shader file of the
engine, with every version of every name it had on any branch, and a hash of every
shader file TombEngine ever shipped. A game with shaders of its own holds a compiled copy of
all of them: a change to the engine's reaches it once this file is made anew and the game is
converted again. An array given to a function is copied by glslang's code, and nothing takes the
copies out again: read constant arrays where they are.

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
    node test/convert-game.ts [--no-videos] <tenshaderc.mjs> <tenvideo.mjs> <archive.zip> [out]
    node test/convert-corpus.ts <tenshaderc.mjs> <corpus folder> [level id ...]
    node test/migrate-level.ts <level.ten> [migrated.ten]
    node test/migrate-corpus.ts <archive.zip ...>
    node test/normal-check.ts <level.ten of 1.10>

port the shader folder of each game (one folder per game) and report each file and
edit; compile a folder; build each game's shaders and check their interface is the
engine's; convert videos, or say what each needs, reporting speed and size; convert a
game's archive, writing it as a game of the test platform (`ten-web`, `<out>/Engine`
and `<out>/web-files.json`); convert every archive of a folder, its older levels
migrated, reporting one line a game and the games refused; migrate a level; migrate every
level of archives the converter would migrate (a check of the layouts walked); check how
Tomb Editor made the face normals of a 1.10 level.

Node has no WebCodecs, so videos convert there in WebAssembly only. For the browser's
codecs, `test/browser/serve.ts` serves this folder to a browser (TypeScript stripped
of its types) and `test/browser/convert-video.html?video=<url>&...` converts videos
there and checks the browser plays each result (`&webcodecs=0`: WebAssembly only).
