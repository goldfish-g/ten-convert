// Compiles a game's HLSL shaders into the GLSL ES 3.00 manifest the web engine loads
// (Shaders/WebGL.tenshaders), in the browser.
//
// The same work as TombEngine/Tools/WebGL/compile_shaders.py, which the engine's build
// runs with DXC: the same rewrites of Direct3D features GLSL ES lacks, the same variants,
// the same manifest. The compiler is tenshaderc (tools/shaderc), glslang and SPIRV-Cross
// built for WebAssembly, which gives the constant buffers as Direct3D packs them and as
// std140 lays them out, and names stage inputs and outputs after their semantics.

// The variants ShaderManager.cpp loads, as (file, entry point, stages, defines). Stages
// are "VS", "PS" or "VSPS"; the entry functions are named <stage><entry>.
const SMAA_DEFINES: Record<string, string> = { SMAA_HLSL_4_1: '1' };
type Defines = Record<string, string> | 'smaa';
export const VARIANTS: [string, string, string, Defines][] = [
	// LoadAAShaders()
	['SMAA', 'EdgeDetection', 'VS', 'smaa'],
	['SMAA', 'LumaEdgeDetection', 'PS', 'smaa'],
	['SMAA', 'ColorEdgeDetection', 'PS', 'smaa'],
	['SMAA', 'DepthEdgeDetection', 'PS', 'smaa'],
	['SMAA', 'BlendingWeightCalculation', 'VSPS', 'smaa'],
	['SMAA', 'NeighborhoodBlending', 'VSPS', 'smaa'],
	['FXAA', '', 'PS', {}],
	// LoadCommonShaders()
	['Rooms', '', 'VSPS', {}],
	['Rooms', '', 'PS', { TRANSPARENT: '' }],
	['RoomAmbient', '', 'VSPS', {}],
	['RoomAmbient', 'Sky', 'VSPS', {}],
	['Objects', '', 'VSPS', {}],
	['Sky', '', 'VSPS', {}],
	['Solid', '', 'VSPS', {}],
	['Inventory', '', 'VSPS', {}],
	['FullScreenQuad', '', 'VSPS', {}],
	['ShadowMap', '', 'VSPS', { SHADOW_MAP: '' }],
	['HUD', '', 'VS', {}],
	['HUD', 'ColoredHUD', 'PS', {}],
	['HUD', 'TexturedHUD', 'PS', {}],
	['HUD', 'TexturedHUDBar', 'PS', {}],
	['InstancedSprites', '', 'VSPS', {}],
	['GBuffer', '', 'PS', {}],
	['GBuffer', 'Rooms', 'VS', {}],
	['GBuffer', 'Objects', 'VS', {}],
	// LoadPostprocessShaders()
	['PostProcess', '', 'VSPS', {}],
	['PostProcess', 'Monochrome', 'PS', {}],
	['PostProcess', 'Negative', 'PS', {}],
	['PostProcess', 'Exclusion', 'PS', {}],
	['PostProcess', 'Distortion', 'PS', {}],
	['PostProcess', 'DOFDownsample', 'PS', {}],
	['PostProcess', 'DOFFarBlur', 'PS', {}],
	['PostProcess', 'DOFNearDilate', 'PS', {}],
	['PostProcess', 'DOFNearBlur', 'PS', {}],
	['PostProcess', 'DOFComposite', 'PS', {}],
	['PostProcess', 'FinalPass', 'PS', {}],
	['PostProcess', 'LensFlare', 'PS', {}],
	['PostProcess', 'Downscale', 'PS', {}],
	['PostProcess', 'Blur', 'PS', {}],
	['PostProcess', 'GlowCombine', 'PS', {}],
	['SSAO', '', 'PS', {}],
	['SSAO', 'Blur', 'PS', {}],
];

// The SMAA shaders get the size of the screen as a macro on Windows. Here they read it
// from a constant buffer in a slot the engine leaves free, which the graphics device fills
// from the macro it is given.
const SMAA_METRICS_REGISTER = 12;
const SMAA_METRICS_NAME = 'TENWebSmaaRtMetrics';

// Register spaces kept apart in SPIR-V, so each binding tells its HLSL register.
const B_SHIFT = 0;
const T_SHIFT = 100;
const S_SHIFT = 200;
const U_SHIFT = 300;

// Structured buffers become textures of float4 texels this wide (WebGL 2 has no storage
// buffers). The graphics device lays the elements out the same way.
const DATA_TEXTURE_WIDTH = 2048;

// Samplers declared with an effect state block get registers from this one up. TombEngine
// binds its own samplers to s1-s6.
const EFFECT_SAMPLER_FIRST_REGISTER = 10;

const SOURCE_DIRECTORY = '/shaders';

// The Emscripten module of tenshaderc (tools/shaderc).
export interface TenShaderc {
	FS: {
		mkdir(path: string): void;
		writeFile(path: string, data: string | Uint8Array): void;
		readdir(path: string): string[];
		unlink(path: string): void;
		analyzePath(path: string): { exists: boolean };
	};
	ccall(name: string, returnType: string | null, argTypes: string[], args: unknown[]): number;
	UTF8ToString(pointer: number): string;
}

interface SamplerState {
	filter: string;
	mip: string;
	address: string[];
	register: number;
}

interface ReflectionMember {
	name: string;
	type: string;
	offset: number;
	array?: number[];
	array_stride?: number;
	array_size_is_literal?: boolean[];
	matrix_stride?: number;
	row_major?: boolean;
}

interface Reflection {
	types: Record<string, { name: string; members: ReflectionMember[] }>;
	ubos?: { name: string; type: string; binding: number; block_size: number }[];
	separate_images?: { name: string; binding: number }[];
	separate_samplers?: { name: string; binding: number }[];
	inputs?: { name: string; location: number }[];
}

interface CompileResult {
	ok: boolean;
	log: string;
	glsl?: string;
	dx?: Reflection;
	gl?: Reflection;
}

interface Ubo {
	block: string;
	register: number;
	size: number;
	copies: [number, number, number][];
	array: [string, number, number, number] | null;
}

interface StageShader {
	glsl: string;
	ubos: Ubo[];
	textures: { uniform: string; type: string; t: number; s: number }[];
	inputs: { semantic: string; index: number; location: number }[];
	smaaMetrics: boolean;
}

export class ShaderCompileError extends Error {}

function fail(message: string): never {
	throw new ShaderCompileError(message);
}

// Source rewrites (as compile_shaders.py).

function parseStructFields(source: string, name: string): [string, number, string][] | null {
	const match = new RegExp('struct\\s+' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\};').exec(source);
	if (!match)
		return null;

	const fields: [string, number, string][] = [];
	for (let line of match[1].split(';')) {
		line = line.replace(/\/\/.*/g, '').trim();
		if (!line)
			continue;
		const m = /^(float|int|uint|dword)([1-4]?)\s+(\w+)$/.exec(line);
		if (!m)
			return null;
		fields.push([m[1], Number(m[2] || 1), m[3]]);
	}
	return fields;
}

// StructuredBuffer<T> declarations become float4 data textures.
function rewriteStructuredBuffers(text: string, allSources: string[]): [string, string[]] {
	const names: string[] = [];
	const pattern = /StructuredBuffer\s*<\s*(\w+)\s*>\s*(\w+)\s*:\s*register\s*\(\s*(t\d+)\s*\)\s*;/g;

	const result = text.replace(pattern, (_whole, typeName: string, varName: string, register: string) => {
		names.push(varName);
		let fields: [string, number, string][] | null = null;
		for (const source of allSources) {
			fields = parseStructFields(source, typeName);
			if (fields)
				break;
		}
		if (!fields)
			fail(`Can't turn StructuredBuffer<${typeName}> into a texture: unsupported struct.`);

		const size = fields.reduce((sum, [, count]) => sum + count, 0);
		const texels = Math.floor((size + 3) / 4);
		const lines = [`Texture2D<float4> ${varName} : register(${register});`];
		lines.push(`${typeName} TENWebLoad${varName}(uint index)`);
		lines.push('{');
		lines.push(`    ${typeName} result;`);
		for (let i = 0; i < texels; i++) {
			lines.push(`    float4 texel${i} = ${varName}.Load(int3(int((index * ${texels}u + ${i}u) % ${DATA_TEXTURE_WIDTH}u), ` +
				`int((index * ${texels}u + ${i}u) / ${DATA_TEXTURE_WIDTH}u), 0));`);
		}
		let offset = 0;
		for (const [scalar, count, field] of fields) {
			const parts: string[] = [];
			for (let c = 0; c < count; c++) {
				const component = `texel${Math.floor((offset + c) / 4)}.${'xyzw'[(offset + c) % 4]}`;
				parts.push(scalar === 'float' ? component : `as${scalar === 'uint' || scalar === 'dword' ? 'uint' : 'int'}(${component})`);
			}
			const value = (count === 1) ? parts[0] : `${scalar}${count}(${parts.join(', ')})`;
			lines.push(`    result.${field} = ${value};`);
			offset += count;
		}
		lines.push('    return result;');
		lines.push('}');
		return lines.join('\n') + '\n#define TENWEB_SB_' + varName + '\n';
	});

	return [result, names];
}

// Samplers declared with an effect state block get a register of their own. D3DCompile
// ignores the state block and leaves such samplers unbound; the manifest keeps the filter
// and addressing the block asks for.
function rewriteEffectSamplers(text: string, samplerStates: Map<string, SamplerState>): string {
	return text.replace(/SamplerState\s+(\w+)\s*\{([^}]*)\}\s*;/g, (_whole, name: string, block: string) => {
		const state: SamplerState = { filter: 'linear', mip: 'linear', address: ['clamp', 'clamp', 'clamp'], register: 0 };
		const filter = /Filter\s*=\s*(\w+)/.exec(block);
		if (filter) {
			const value = filter[1].toUpperCase();
			state.filter = (value.startsWith('MIN_MAG_MIP_POINT') || value.startsWith('MIN_MAG_POINT')) ? 'point' : 'linear';
			state.mip = value.endsWith('MIP_POINT') ? 'point' : 'linear';
		}
		'UVW'.split('').forEach((axis, i) => {
			const address = new RegExp(`Address${axis}\\s*=\\s*(\\w+)`).exec(block);
			if (address)
				state.address[i] = address[1].toLowerCase();
		});
		if (!samplerStates.has(name))
			samplerStates.set(name, { ...state, register: EFFECT_SAMPLER_FIRST_REGISTER + samplerStates.size });
		return `SamplerState ${name} : register(s${samplerStates.get(name)!.register});`;
	});
}

// float2/float3 padding members become scalars: Direct3D packs a float3 right after a
// float, std140 aligns it to 16 bytes. As scalars they keep their offsets in both.
function splitPaddingVectors(text: string): string {
	return text.replace(/\b(float|int|uint)([23])\s+(\w*[Pp]adding\w*)\s*;/g, (_whole, scalar: string, count: string, name: string) =>
		Array.from({ length: Number(count) }, (_, i) => `${scalar} ${name}_${'xyz'[i]};`).join(' '));
}

// Effect-file state objects and techniques, which D3DCompile ignores, go.
function stripEffectBlocks(text: string): string {
	const pattern = /\b(DepthStencilState|BlendState|RasterizerState|technique10|technique11|technique)\s+\w+\s*\{/;
	for (;;) {
		const match = pattern.exec(text);
		if (!match)
			return text;
		let depth = 1;
		let i = match.index + match[0].length;
		while (depth > 0 && i < text.length) {
			if (text[i] === '{')
				depth++;
			else if (text[i] === '}')
				depth--;
			i++;
		}
		if (text[i] === ';')
			i++;
		text = text.slice(0, match.index) + text.slice(i);
	}
}

const SAMPLE_CMP_HELPER = `
#ifndef TENWEB_SAMPLE_CMP
#define TENWEB_SAMPLE_CMP

float TENWebCompareTexel(float reference, float texel)
{
    return reference <= texel ? 1.0f : 0.0f;
}

float TENWebSampleCmp(Texture2DArray tex, float3 location, float reference)
{
    uint width, height, layers;
    tex.GetDimensions(width, height, layers);
    float2 position = location.xy * float2(width, height) - 0.5f;
    int2 base = int2(floor(position));
    float2 weight = position - floor(position);
    int layer = clamp(int(round(location.z)), 0, int(layers) - 1);
    int2 limit = int2(width, height) - 1;
    float s00 = TENWebCompareTexel(reference, tex.Load(int4(clamp(base, 0, limit), layer, 0)).r);
    float s10 = TENWebCompareTexel(reference, tex.Load(int4(clamp(base + int2(1, 0), 0, limit), layer, 0)).r);
    float s01 = TENWebCompareTexel(reference, tex.Load(int4(clamp(base + int2(0, 1), 0, limit), layer, 0)).r);
    float s11 = TENWebCompareTexel(reference, tex.Load(int4(clamp(base + int2(1, 1), 0, limit), layer, 0)).r);
    return lerp(lerp(s00, s10, weight.x), lerp(s01, s11, weight.x), weight.y);
}

float TENWebSampleCmp(Texture2D tex, float2 location, float reference)
{
    uint width, height;
    tex.GetDimensions(width, height);
    float2 position = location * float2(width, height) - 0.5f;
    int2 base = int2(floor(position));
    float2 weight = position - floor(position);
    int2 limit = int2(width, height) - 1;
    float s00 = TENWebCompareTexel(reference, tex.Load(int3(clamp(base, 0, limit), 0)).r);
    float s10 = TENWebCompareTexel(reference, tex.Load(int3(clamp(base + int2(1, 0), 0, limit), 0)).r);
    float s01 = TENWebCompareTexel(reference, tex.Load(int3(clamp(base + int2(0, 1), 0, limit), 0)).r);
    float s11 = TENWebCompareTexel(reference, tex.Load(int3(clamp(base + int2(1, 1), 0, limit), 0)).r);
    return lerp(lerp(s00, s10, weight.x), lerp(s01, s11, weight.x), weight.y);
}

#endif
`;

// SampleCmp on float textures becomes the filtering Direct3D does: the shadow map is an
// R32_FLOAT colour texture read with a linear comparison sampler, and GLSL ES only
// compares depth textures, so four texels are compared and filtered bilinearly.
function rewriteComparisonSampling(text: string): string {
	const pattern = /(\w+)\.SampleCmp(?:LevelZero)?\s*\(\s*\w+\s*,/g;
	if (!pattern.test(text))
		return text;
	return SAMPLE_CMP_HELPER + text.replace(pattern, 'TENWebSampleCmp($1,');
}

// glslang reads HLSL a little more strictly than D3DCompile.
function rewriteForGlslang(text: string): string {
	return text.replace(/\bunsigned\s+int\b/g, 'uint');
}

function prepareSources(sources: Map<string, string>): { files: Map<string, string>; bufferNames: string[]; samplerStates: Map<string, SamplerState> } {
	const files = new Map<string, string>();
	const bufferNames: string[] = [];
	const samplerStates = new Map<string, SamplerState>();
	const all = [...sources.values()];

	for (const [name, original] of sources) {
		let text: string;
		let names: string[];
		[text, names] = rewriteStructuredBuffers(original, all);
		text = rewriteEffectSamplers(text, samplerStates);
		text = stripEffectBlocks(text);
		text = splitPaddingVectors(text);
		text = rewriteComparisonSampling(text);
		text = rewriteForGlslang(text);
		files.set(name, text);
		bufferNames.push(...names);
	}

	for (const [name, text] of files) {
		let rewritten = text;
		for (const varName of bufferNames)
			rewritten = rewritten.replace(new RegExp(`\\b${varName}\\s*\\[([^\\[\\]]+)\\]`, 'g'), `TENWebLoad${varName}($1)`);
		files.set(name, rewritten);
	}

	return { files, bufferNames, samplerStates };
}

// Windows finds files whatever their case, and the engine relies on it (it loads
// "FullScreenQuad" from FullscreenQuad.hlsl).
function sourceFile(files: Map<string, string>, base: string): string {
	const names = new Map([...files.keys()].map(name => [name.toLowerCase(), name]));
	for (const extension of ['.hlsl', '.fx']) {
		const found = names.get((base + extension).toLowerCase());
		if (found)
			return found;
	}
	fail(`Shader source ${base}.hlsl not found.`);
}

// Constant buffer layouts.

const COMPONENTS = new Map<string, number>();
for (const prefix of ['', 'i', 'u', 'b', 'd']) {
	for (const n of [2, 3, 4])
		COMPONENTS.set(`${prefix}vec${n}`, n);
}
for (const scalar of ['float', 'int', 'uint', 'bool', 'double'])
	COMPONENTS.set(scalar, 1);

// (offset, bytes) of every scalar or vector of a block, in member order.
function layoutLeaves(types: Reflection['types'], typeName: string, base: number): [number, number][] {
	const leaves: [number, number][] = [];
	for (const member of types[typeName].members) {
		const count = (member.array ?? []).reduce((product, dim) => product * dim, 1);
		const stride = member.array_stride ?? 0;
		for (let i = 0; i < count; i++)
			leaves.push(...memberLeaves(types, member, base + member.offset + i * stride));
	}
	return leaves;
}

function memberLeaves(types: Reflection['types'], member: ReflectionMember, offset: number): [number, number][] {
	const kind = member.type;
	if (kind in types)
		return layoutLeaves(types, kind, offset);

	const matrix = /^d?mat(\d)(?:x(\d))?$/.exec(kind);
	if (matrix) {
		const columns = Number(matrix[1]);
		const rows = Number(matrix[2] || columns);
		const stride = member.matrix_stride ?? 16;
		const [vectors, size] = member.row_major ? [rows, columns] : [columns, rows];
		return Array.from({ length: vectors }, (_, i) => [offset + i * stride, size * 4] as [number, number]);
	}

	const components = COMPONENTS.get(kind);
	if (components === undefined)
		fail(`Unknown constant buffer member type ${kind}.`);
	return [[offset, components * 4]];
}

// Copies that move a constant buffer from Direct3D packing to std140.
function layoutCopies(dxTypes: Reflection['types'], dxType: string, glTypes: Reflection['types'], glType: string): [number, number, number][] {
	const dxLeaves = layoutLeaves(dxTypes, dxType, 0);
	const glLeaves = layoutLeaves(glTypes, glType, 0);
	if (dxLeaves.length !== glLeaves.length)
		fail("Constant buffer layouts don't match member for member.");

	const copies: [number, number, number][] = [];
	for (let i = 0; i < dxLeaves.length; i++) {
		const [source, size] = dxLeaves[i];
		const [destination, glSize] = glLeaves[i];
		if (size !== glSize)
			fail('Constant buffer member sizes differ between layouts.');
		const last = copies[copies.length - 1];
		if (last && last[0] + last[2] === source && last[1] + last[2] === destination)
			last[2] += size;
		else
			copies.push([source, destination, size]);
	}
	return copies;
}

// The array a block ends with, as (name, offset, stride, length): devices whose uniform
// blocks hold only 16 KB get it shorter (see WebGL2ShaderLibrary.cpp).
function lastArray(types: Reflection['types'], typeName: string): [string, number, number, number] | null {
	const members = types[typeName].members;
	if (members.length === 0)
		return null;
	const last = members.reduce((a, b) => (b.offset > a.offset ? b : a));
	const dims = last.array ?? [];
	if (dims.length !== 1 || !(last.array_size_is_literal ?? [true])[0] || !last.array_stride)
		return null;
	return [last.name, last.offset, last.array_stride, dims[0]];
}

function splitSemantic(name: string): [string, number] {
	const m = /^(.*?)(\d*)$/.exec(name)!;
	return [m[1], Number(m[2] || 0)];
}

export class ShaderCompiler {
	private module: TenShaderc;

	constructor(module: TenShaderc) {
		this.module = module;
		if (!module.FS.analyzePath(SOURCE_DIRECTORY).exists)
			module.FS.mkdir(SOURCE_DIRECTORY);
	}

	private call(name: string, types: string[], args: unknown[]): unknown {
		const pointer = this.module.ccall(name, 'number', types, args);
		const text = this.module.UTF8ToString(pointer);
		this.module.ccall('tenshaderc_free', null, ['number'], [pointer]);
		return JSON.parse(text);
	}

	private compileStage(files: Map<string, string>, fileName: string, stage: 'VS' | 'PS', entry: string,
		defines: Record<string, string>, smaa: boolean): StageShader {
		let src = sourceFile(files, fileName);
		const dxcDefines = { ...defines };
		if (smaa) {
			// SMAA_HLSL_4_1 only adds Gather() to the depth edge detection, which GLSL ES 3.00
			// lacks. Without it SMAA reads the same texels with point samples.
			delete dxcDefines.SMAA_HLSL_4_1;
			const wrapper = `TENWeb_${fileName}_${stage}${entry}.hlsl`;
			this.module.FS.writeFile(`${SOURCE_DIRECTORY}/${wrapper}`,
				`cbuffer TENWebSmaa : register(b${SMAA_METRICS_REGISTER}) { float4 ${SMAA_METRICS_NAME}; };\n` +
				`#define SMAA_RT_METRICS ${SMAA_METRICS_NAME}\n` +
				`#include "${src}"\n`);
			src = wrapper;
		}

		const preamble = Object.keys(dxcDefines).sort()
			.map(key => `#define ${key}${dxcDefines[key] !== '' ? ' ' + dxcDefines[key] : ''}\n`).join('');
		const what = `${fileName} ${stage}${entry}`;
		const result = this.call('tenshaderc_compile',
			['string', 'number', 'string', 'string', 'number', 'number', 'number', 'number'],
			[`${SOURCE_DIRECTORY}/${src}`, stage === 'VS' ? 0 : 1, stage + entry, preamble, B_SHIFT, T_SHIFT, S_SHIFT, U_SHIFT]) as CompileResult;
		if (!result.ok)
			fail(`Compiling ${what} failed:\n${result.log}`);

		// Direct3D computes in 32-bit floats. SPIRV-Cross gives GLSL ES pixel shaders mediump
		// as default precision, which phones run in 16 bits: world positions overflow and
		// lighting breaks.
		const glsl = result.glsl!
			.replace('precision mediump float;', 'precision highp float;')
			.replace('precision mediump int;', 'precision highp int;');

		const check = this.call('tenshaderc_validate', ['string', 'number'], [glsl, stage === 'VS' ? 0 : 1]) as CompileResult;
		if (!check.ok)
			fail(`Generated GLSL is not valid GLSL ES 3.00 for ${what}:\n${check.log}`);

		const dx = result.dx!;
		const gl = result.gl!;
		const dxUbos = new Map((dx.ubos ?? []).map(ubo => [ubo.binding, ubo]));
		const ubos: Ubo[] = (gl.ubos ?? []).map(ubo => {
			const dxUbo = dxUbos.get(ubo.binding);
			if (!dxUbo)
				fail(`Constant buffer b${ubo.binding} differs between layouts in ${what}.`);
			return {
				block: ubo.name.replace(/\./g, '_'),
				register: ubo.binding - B_SHIFT,
				size: ubo.block_size,
				copies: layoutCopies(dx.types, dxUbo.type, gl.types, ubo.type),
				array: lastArray(gl.types, ubo.type),
			};
		});

		const images = gl.separate_images ?? [];
		const samplers = gl.separate_samplers ?? [];
		const textures: StageShader['textures'] = [];
		for (const [, samplerType, uniform] of glsl.matchAll(/uniform\s+(?:\w+\s+)?(\w+)\s+(SPIRV_Cross_Combined\w+)\s*;/g)) {
			let found: [{ binding: number }, { binding: number } | null] | null = null;
			for (const image of images) {
				for (const sampler of samplers) {
					if (uniform === 'SPIRV_Cross_Combined' + image.name + sampler.name)
						found = [image, sampler];
				}
			}
			// A texture read with Load() gets a dummy sampler.
			if (!found) {
				for (const image of images) {
					if (uniform === 'SPIRV_Cross_Combined' + image.name + 'SPIRV_Cross_DummySampler')
						found = [image, null];
				}
			}
			if (!found)
				fail(`Can't map ${uniform} to its registers in ${what}.`);
			const [image, sampler] = found;
			textures.push({ uniform, type: samplerType, t: image.binding - T_SHIFT, s: sampler ? sampler.binding - S_SHIFT : -1 });
		}

		const inputs: StageShader['inputs'] = [];
		if (stage === 'VS') {
			for (const input of gl.inputs ?? []) {
				const [semantic, index] = splitSemantic(input.name.replace(/^in_var_/, ''));
				inputs.push({ semantic, index, location: input.location });
			}
		}

		return { glsl, ubos, textures, inputs, smaaMetrics: smaa };
	}

	// Compiles a shader folder (file name to text) into the manifest WebGL2ShaderLibrary.cpp reads.
	compile(sources: Map<string, string>, progress?: (key: string) => void): string {
		for (const name of this.module.FS.readdir(SOURCE_DIRECTORY)) {
			if (name !== '.' && name !== '..')
				this.module.FS.unlink(`${SOURCE_DIRECTORY}/${name}`);
		}

		const shaderSources = new Map([...sources].filter(([name]) => /\.(hlsl|hlsli|fx|h)$/i.test(name)));
		const { files, bufferNames, samplerStates } = prepareSources(shaderSources);
		for (const [name, text] of files)
			this.module.FS.writeFile(`${SOURCE_DIRECTORY}/${name}`, text);

		const shaders = new Map<string, StageShader>();
		for (const [fileName, entry, stages, defines] of VARIANTS) {
			const presets: (string | null)[] = (defines === 'smaa') ? ['SMAA_PRESET_MEDIUM', 'SMAA_PRESET_ULTRA'] : [null];
			for (const preset of presets) {
				const variantDefines: Record<string, string> = preset ? { ...SMAA_DEFINES, [preset]: '' } : { ...(defines as Record<string, string>) };
				for (const stage of ['VS', 'PS'] as const) {
					if (!stages.includes(stage))
						continue;
					const key = variantKey(fileName, stage, entry, variantDefines);
					progress?.(key);
					shaders.set(key, this.compileStage(files, fileName, stage, entry, variantDefines, preset !== null));
				}
			}
		}

		return writeManifest(shaders, bufferNames, [...samplerStates.values()].sort((a, b) => a.register - b.register));
	}
}

// Same key the graphics device builds from a ShaderCompileRequest. The SMAA metrics macro
// is left out: its value moves to a constant buffer.
function variantKey(fileName: string, stage: string, entry: string, defines: Record<string, string>): string {
	const parts = Object.keys(defines).sort().filter(key => key !== 'SMAA_RT_METRICS').map(key => `${key}=${defines[key]}`);
	return `${fileName}|${stage}|${entry}|${parts.join(';')}`;
}

// The manifest in the line format WebGL2ShaderLibrary.cpp reads: each line a keyword and
// space-separated values; a shader's GLSL follows its "glsl <bytes>" line verbatim.
function writeManifest(shaders: Map<string, StageShader>, _bufferNames: string[], samplerStates: SamplerState[]): string {
	const out = ['TENWEBSHADERS 1', `datatexturewidth ${DATA_TEXTURE_WIDTH}`, `smaametrics ${SMAA_METRICS_REGISTER}`];
	for (const state of samplerStates)
		out.push(`samplerstate ${state.register} ${state.filter} ${state.mip} ${state.address.join(' ')}`);
	let text = out.join('\n') + '\n';

	const encoder = new TextEncoder();
	for (const [key, shader] of shaders) {
		const lines = [`shader ${key}`, `smaa ${shader.smaaMetrics ? 1 : 0}`];
		for (const ubo of shader.ubos) {
			const copies = ubo.copies.map(copy => copy.join(' ')).join(' ');
			let line = `ubo ${ubo.block} ${ubo.register} ${ubo.size} ${ubo.copies.length} ${copies}`;
			if (ubo.array)
				line += ` ${ubo.array.join(' ')}`;
			lines.push(line);
		}
		for (const texture of shader.textures)
			lines.push(`texture ${texture.uniform} ${texture.type} ${texture.t} ${texture.s}`);
		for (const input of shader.inputs)
			lines.push(`input ${input.semantic} ${input.index} ${input.location}`);
		lines.push(`glsl ${encoder.encode(shader.glsl).length}`);
		text += lines.join('\n') + '\n' + shader.glsl + '\nend\n';
	}
	return text;
}
