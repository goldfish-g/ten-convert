# How ten-convert works

What the converter does with each part of a game, and why. For running and testing it, see
the [README](../README.md).

The web engine is one version of TombEngine, 2.0.2, built for the browser
([goldfish-g/TombEngine](https://github.com/goldfish-g/TombEngine/tree/feature/webgl/Tools/WebGL)).
Paths such as `Specific/level.cpp` and `Tools/WebGL` are in there. The corpus is 88 games
made with TombEngine from TRCustoms, by their numbers there.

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
- the author's documents (txt, md, rtf, pdf, doc, docx, odt, html), from the game's folder and
  from beside it, go into `Documents/`, readmes first (`src/documents.ts`): 70 games of the
  corpus have some, and one may be passed on only with its readme. Texts in the engine's own
  folders are none of the player's;
- every other file goes into the package as it is, read from the archive when stored.

Of the 88 games 87 convert: 13 made with TombEngine 2.0, 28 with 1.11, 12 with 1.10, 10 with
1.9, 3 with 1.8, 5 with 1.7 and 16 with 1.0.1 to 1.5. The other, Arms Race (3457), is refused:
it only runs in a TombEngine 1.0.0 its author, JesseG (wolfcheese), changed for it
(<https://github.com/wolfcheese/ArmsRace>), with weapons that stop time, freeze water, teleport
Lara and lower her gravity. Its `Scripts/Gameflow.lua` tells, as any
other game's would: it gives a level a field no TombEngine has (`src/own-engine.ts`).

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

Versions before 2.0 also lit the same level otherwise, and the web engine does as they did when
a level says which one it was made for: its number stands in the last place of the migrated
level's version, as 10 * minor + patch (2.0.2.92 for one of 1.9.2; Tomb Editor writes 0 there).
Once in the level, it tells the engine all that may still turn out to be different. What the
engine does by it so far (`MadeFor` in its source):

| Made for | Drawn as that version did |
| --- | --- |
| before 2.0 | a lamp adds at most 1 to a color (2 since), corners of meshes keep colors above 1, a tint also colors the light of the room, ropes, projectiles, glowing meshes, the color of a lamp counts for its shadow, surfaces of water sway by their place on the screen |
| 1.7 to 1.11.1 | statics receive shadows |
| before 1.11 | the yellow light and the grain of items in the menus |
| before 1.10 | shine of at most 1, that of spot lights with the cone of 1.5; in the level, faces without a direction (normals, tangents or binormals Tomb Editor wrote as not a number, or nothing, a few in most levels) get no light but the room's (before 1.3, only the normals count for objects). Since then those that have a normal are lit like the others, and so are items in the menus of every version |
| before 1.9.2 | the light of a room gives objects at most 1, a shadow lamp takes no more than that |
| before 1.8 | smoke and other sprites in fog bulbs |
| before 1.7.1 | round shadows, darker |
| before 1.7 | lamps of at most 1, the cone of spot lights, moving lights in rooms, shadows that fade with the distance and fall on rooms alone |
| before 1.1 | the direction of suns and spot lights on objects |

Two things also work as they did:

| Made for | Works as in that version |
| --- | --- |
| before 2.0 | teeth spikes: with the number 1 they stand out at once, without a sound and without hurting Lara if she stands there; switched off and on again, all of them come without a sound and kill her at once |
| before 1.9 | pulleys: 1.9 rewrote them together with their animations, and with those of an older level Lara would hold on for ever |

The shaders the game came with tell the version (`level/made-for.ts`), not the level: in the
corpus one game of 1.11.1 has 1.10.0's shaders, and two with levels of 1.10.0 came with 1.10.1.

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

Animations that jump back to their start get a command in levels made before 1.5
(`level/jumps.ts`). The steps of an escalator move on by one step, then all jump back by one,
which nobody saw while TombEngine drew one picture for each of the game's thirty steps a second.
1.5 draws pictures in between, and halfway through the jump the steps are in the wrong place.
It also brought the command that leaves those pictures out where an animation jumps
(DisableInterpolation), which the author of an older level couldn't set. Lara, vehicles, creatures
and whatever its animation moves along don't get it, as it would hold up their own way too.
Levels for 1.5 and later stay as they are: there the PC shows the same.

The number a level's author gives a thing (its OCB) came to mean something else for some objects.
`level/old-numbers.ts` writes those as 2.0.2 reads them, by the TombEngine the level was made for:

| Made for | Thing | What its number said, and what is written |
| --- | --- | --- |
| before 1.2 | pushable blocks | whether one falls, and whether Lara can climb it and stand on it. 1.2 gave those she can climb objects of their own: such a block becomes one, with its model |
| 1.0.9 to 1.2 | keyholes | Lara's animation there, while the trigger said whether she keeps the key. Since 1.3 the number's sign says it, so it gets the sign that goes with its trigger |
| before 1.10 | flames (FLAME_EMITTER2) | with a 4, a large one, which has been the smallest since; it gets a 5, as large as it was |
| before 2.0 | spiky walls | without one, a wall that stands still when it is set off, and hurts. 2.0.2 moves it, so it gets the flag of things that are on until they are set off: nothing starts it, and being set off leaves it standing |

Which of them mean something else was found by comparing what the source of each version does with
them. `test/object-numbers.ts` keeps that comparison, and shows what the next version changes.

A level in the container of 1.10 is read in the layout its version says, else in the others
that container held: some levels say 1.11 with 1.10's layout, and one was made with a test
build of 1.11, which had 1.11's animations and still 1.10's flyby cameras.

## Videos

Games ship videos of 1080p, 1440p, even 8K, some in HEVC, which many browsers can't
play, some in Matroska, which Safari can't. A video stays as its author sent it where it can
(`src/video/index.ts`):

- H.264 of at most 1920x1080 (or 1080x1920) in MP4 as it is;
- the same in another container with its packets put into MP4, nothing decoded: under two
  seconds for 200 MB;
- the same with pixels that aren't square with its marks set to square (`src/video/square.ts`).
  Browsers would stretch it (1280x720 to 1920x720 in four videos of 3913), and the Windows
  engine doesn't. The numbers are written over in the track's header, the `pasp` box and the
  SPS, so nothing in the file moves;
- HEVC of that size where the browser plays it.

Any other video is decoded, scaled to at most 1280x720 (or 720x1280) and encoded again as
H.264, its sound copied. A video with other sound than AAC or MP3 is left as it is, and
reported. Packets of sound that hold only zeros, which some recorders write at the end, are
left out where the container is written anew: Chromium stops a video at one (two of 3946).

Every video that stays is tried in the browser first (`src/video/shows.ts`). A browser that
can't decode one may play its sound and show nothing, black, or one flat colour, so the
trial looks for a picture with something in it. Many videos begin in black, so it looks at
up to eight places before it gives up. What isn't shown is encoded again. Browsers may show
nothing in a page nobody sees: what fails there is tried again once somebody does. Chromium
doesn't even load a video there until something has played in the page, so the trial plays a
small moving picture of its own first.

Videos that change their container or are encoded again are named `.mp4`; the web engine
finds `Intro.mkv` as `Intro.mp4`.

To encode a video, the browser's own codecs (WebCodecs) come first: phones encode in
hardware. Where the browser can't decode it (HEVC in many), `tenvideo` (`tools/video`) does
that in WebAssembly, with FFmpeg's H.264 and HEVC decoders and scaler, and the browser still
encodes. Where it can't encode either, or fails on the way (some hardware takes no 8K),
`tenvideo` does all of it, with x264. It is fetched only for a video that needs it. Browsers
encode at a bitrate (no more than most of the source's), x264 at a quality.

Of the 116 videos of the 88 TEN games on TRCustoms, 90 stay as they are, 11 get another
container, 5 other marks, 5 are encoded again, and 5 are HEVC.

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
- a line the builder took out that adds what a function gives to a color (`output.xyz +=
  DoSpecularSun(...)`, the shine of items in the menus) is taken out where the engine's file
  does the same with that function, whatever it calls the color and gives the function. 1.10
  wrote most of these lines anew for its materials;
- an edit the engine's file already has is left as it is; an edit whose code
  TombEngine has rewritten since is reported as lost, and the engine's code stays;
- files of no shader TombEngine has (stray copies, other tools' shaders) are unused.

The ported files, with the engine's others, are then compiled into the manifest the web
engine loads (`Shaders/WebGL.tenshaders`) by `src/shaders/compile.ts`, which does in the
browser what the engine's build does with `Tools/WebGL/compile_shaders.py`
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

