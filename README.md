# ten-convert

Converts games made with [TombEngine](https://github.com/TombEngine/TombEngine) so that they
play in the browser, on
[a build of TombEngine 2.0.2 for the web](https://github.com/goldfish-g/TombEngine/tree/feature/webgl/Tools/WebGL).

It takes a game's archive as its author published it and gives the files the web build plays:

- **Levels** of older versions are brought to the layout of 2.0, and look and play as they did.
- **Scripts** get the names and settings TombEngine changed since.
- **Shaders** an author edited are carried over to the web build's shaders.
- **Videos** stay as their author sent them where the browser plays them, up to 1080p. The
  others become H.264 in MP4, at most 1280x720, which every browser plays.
- What only Windows uses is left out. Everything else stays as it is, the author's readme and
  other documents included, which the page can show to the player (`game.documents`).

It runs in the browser, on the player's own device, and in Node for tests.
[How it works](docs/how-it-works.md) has the details.

## Which games

Levels of TombEngine 1.0.0 to 1.11 are converted, those of 2.0 are taken as they are. Of
the 88 games from [TRCustoms](https://trcustoms.org) we tried 87 convert. The other, Arms Race
(3457), only runs in an engine its author changed for it.
Whether a game may be passed on is for its author to say: this repository holds no games and
no files of any.

## Using it

It is written in TypeScript that Node 24 and bundlers such as Vite take as it is. Its one
dependency is [mediabunny](https://mediabunny.dev), for reading and writing video files.

    npm install
    node test/convert-game.ts wasm/tenshaderc.mjs wasm/tenvideo.mjs game.zip out

In a page, best in a worker:

```ts
import { convertGame } from './ten-convert/src/game.ts';

const game = await convertGame(files, { shaderPack, shaderCompiler, tenVideo, showsVideo });
for (const file of game.files)
    await store(file.path, await file.read());
```

`files` lists the archive: each file's `path`, `size` and `read()`, which gives a Blob, and
where the archive can give a file's first bytes without unpacking the rest, `head(bytes)`: the
largest games then start up to a minute sooner. A game reaches two gigabytes, so a file is
read, and converted, only when it is asked for. The three functions load the parts most games
do not need: the shader history (`data/`), the shader compiler and the video converter
(`wasm/`). `test/convert-game.ts` shows how. A game that cannot be played throws
`UnplayableGameError`, with the reason.

`showsVideo` tries a video in the browser, so that one it does not show is converted
(`src/video/shows.ts`). A worker has no `<video>`: there it asks the page, which has the
answer. Left out, every browser is taken to show H.264 and none HEVC.

The `version` in `package.json` is raised with each change to what the converter makes, and
`src/changes.ts` says which games gain from it. An app that keeps `version` and `game.traits`
with a game can so offer to convert it again when that makes it better, and only then:
`gainsFrom(version, traits)`.

`game.needs` tells what not every device has, from the game's files alone (`src/needs.ts`):
`online` for a game with online play, which stays off in the browser, and `largestLevel`, the
bytes of its largest level once unpacked. In TombEngine for the browser a game takes about 2.3
times those, and 600 MB beside them.

## A newer TombEngine

The web engine is one version of TombEngine, and games come out for the next one before it is
released. They call themselves by the version before, so `src/newer-engine.ts` goes by what
their first scripts call: a command or a section of the settings the web engine does not have
stops the game before it begins, and the converter says so instead. What the web engine has is
listed in `src/script-names.ts`. **With every new version of the web engine, write that list
again**, or games that would play are refused:

    node tools/script-names.ts <TombEngine repository>

A new version can also read a number of a level otherwise than the one before, without saying so:
pulleys, keyholes, pushable blocks and flames did, and games made earlier could not be finished.
`node test/object-numbers.ts <TombEngine repository>` shows every place in the engine's source that
reads a thing's number, every state of its objects and every object's number that is not as in the
list kept beside it. The unit tests compare them too where that source is at hand. For each
difference that older levels would feel, either write the number anew
(`src/level/old-numbers.ts`) or have the engine do as before for levels made before (`MadeFor`).
Then write the list again with `--write`.

A game older than the web engine whose game flow gives a level a field TombEngine never had
was made for an engine its author changed, and is refused too (`src/own-engine.ts`).

## Testing it

All but the first test run on games and levels of your own, as none are kept here:

| | |
|---|---|
| `node --test test/unit.test.ts` | What needs no game |
| `node test/object-numbers.ts <TombEngine repository> [<commit>]` | Shows what the engine reads otherwise than the kept list says, or than at a commit |
| `node test/level-numbers.ts [--object PULLEY] [--below 1.9] <archive.zip ...>` | Lists the things of each level with their numbers |
| `node test/convert-corpus.ts wasm/tenshaderc.mjs <folder>` | Converts every archive of a folder and reports one line a game |
| `node test/migrate-corpus.ts <archive.zip ...>` | Brings every older level of the archives to 2.0 |
| `node test/migrate-level.ts <level.ten> [out.ten]` | Brings one level to 2.0 |
| `node test/level-heads.ts <archive.zip ...>` | Checks that the first bytes of each level tell what the whole one does |
| `node test/convert-video.ts wasm/tenvideo.mjs <video or archive.zip ...> [--plan]` | Converts videos, or only says what each needs |
| `node test/port-shaders.ts <games' shader folders> <the engine's> <out>` | Carries edited shaders over and reports each edit |
| `node test/compile-shaders.ts wasm/tenshaderc.mjs <folder> <out>` | Compiles a folder of shaders |
| `node test/build-shaders.ts wasm/tenshaderc.mjs <games' shader folders> <out>` | Both, and checks the result against the engine's shaders |
| `node test/browser/serve.ts 5193 /=. /tenvideo=wasm` | Serves `test/browser/convert-video.html?video=<url>`, which converts a video as a page does and tries it in the browser |

## Building the compiled parts

`wasm/` holds two parts compiled to WebAssembly. [wasm/README.md](wasm/README.md) says what
they are made from and how to build them.

`tools/make-shader-pack.sh <TombEngine repository>` writes `data/shader-history.json.gz`, and
`tools/script-names.ts` the list named above. Both belong to every new version of the web engine.

## Credits and licences

ten-convert is free software under the [GNU General Public License, version 3](LICENSE).
Not all of it is ours:

- **`data/shader-history.json.gz`** is TombEngine's own code: every version of its shaders. It
  stays under [TombEngine's licence](data/LICENSE), which allows no commercial use. The
  English menu texts in `src/menu-texts.ts` are TombEngine's words too.
- **`wasm/tenvideo.wasm`** contains [FFmpeg](https://ffmpeg.org) and
  [x264](https://www.videolan.org/developers/x264.html), **`wasm/tenshaderc.wasm`** glslang,
  SPIRV-Tools and SPIRV-Cross. Their sources, build scripts and licences are in
  [wasm/README.md](wasm/README.md).

TombEngine is the work of the TombEngine team. This project is not part of theirs.
