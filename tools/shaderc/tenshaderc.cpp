// Compiles TombEngine's HLSL shaders into GLSL ES 3.00 for WebGL 2, in the browser.
//
// The WebAssembly counterpart of what TombEngine/Tools/WebGL/compile_shaders.py does with
// DXC and SPIRV-Cross on the build machine: glslang's HLSL front end makes SPIR-V (DXC has
// no browser build), and SPIRV-Cross makes GLSL of it. The files are read from the module's
// file system, where the caller puts them.
//
// glslang lays constant buffers out as Direct3D packs them, which is how the engine's C++
// structures are laid out. GLSL ES has only std140, so the buffers are laid out again by
// std140 before the GLSL is written, as DXC's -fvk-use-gl-layout does; the reflection of
// both layouts tells the caller how to move a buffer from one to the other.
//
// Stage inputs and outputs are named after their HLSL semantics, so the two stages of a
// program match by name, as GLSL ES needs: vertex inputs in_var_<semantic>, varyings
// tenweb_var_<semantic>, pixel outputs out_var_<semantic>.

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include <emscripten/emscripten.h>

#include <glslang/Public/ResourceLimits.h>
#include <glslang/Public/ShaderLang.h>
#include <SPIRV/GlslangToSpv.h>

#include "spirv_glsl.hpp"
#include "spirv_reflect.hpp"

namespace fs = std::filesystem;
using namespace spirv_cross;

static std::string JsonString(const std::string& text)
{
    std::string out = "\"";
    for (unsigned char c : text)
    {
        switch (c)
        {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (c < 0x20)
            {
                char buffer[8];
                snprintf(buffer, sizeof(buffer), "\\u%04x", c);
                out += buffer;
            }
            else
            {
                out += (char)c;
            }
        }
    }
    return out + "\"";
}

static const char* Result(const std::string& json)
{
    return strdup(json.c_str());
}

static bool ReadFile(const fs::path& path, std::string& text)
{
    std::ifstream file(path, std::ios::binary);
    if (!file)
        return false;
    std::stringstream stream;
    stream << file.rdbuf();
    text = stream.str();
    return true;
}

// Finds a file whatever the case of its name and directories, as Windows does.
static bool FindFile(const fs::path& path, fs::path& found)
{
    std::error_code error;
    if (fs::is_regular_file(path, error))
    {
        found = path;
        return true;
    }

    fs::path current = path.is_absolute() ? fs::path("/") : fs::path(".");
    for (const auto& part : path.relative_path())
    {
        if (part == "." || part.empty())
            continue;
        if (part == "..")
        {
            current = current.parent_path();
            continue;
        }

        fs::path next = current / part;
        if (!fs::exists(next, error))
        {
            std::string wanted = part.string();
            std::transform(wanted.begin(), wanted.end(), wanted.begin(), ::tolower);
            bool matched = false;
            for (const auto& entry : fs::directory_iterator(current, error))
            {
                std::string name = entry.path().filename().string();
                std::transform(name.begin(), name.end(), name.begin(), ::tolower);
                if (name == wanted)
                {
                    next = entry.path();
                    matched = true;
                    break;
                }
            }
            if (!matched)
                return false;
        }
        current = next;
    }

    found = current;
    return fs::is_regular_file(found, error);
}

// #include "x" is looked up beside the file that includes it, as D3DCompile does.
class Includer : public glslang::TShader::Includer
{
public:
    IncludeResult* includeLocal(const char* headerName, const char* includerName, size_t) override
    {
        fs::path base = fs::path(includerName).parent_path();
        fs::path found;
        std::string name = headerName;
        std::replace(name.begin(), name.end(), '\\', '/');
        if (!FindFile((base / name).lexically_normal(), found))
            return nullptr;

        auto* text = new std::string();
        ReadFile(found, *text);
        return new IncludeResult(found.string(), text->c_str(), text->size(), text);
    }

    IncludeResult* includeSystem(const char* headerName, const char* includerName, size_t depth) override
    {
        return includeLocal(headerName, includerName, depth);
    }

    void releaseInclude(IncludeResult* result) override
    {
        if (result != nullptr)
        {
            delete (std::string*)result->userData;
            delete result;
        }
    }
};

static uint32_t RoundUp(uint32_t value, uint32_t alignment)
{
    return (value + alignment - 1) / alignment * alignment;
}

// Size and alignment of a type by std140, laying structs out on the way. rowMajor: the
// member holding the type is a row major matrix (or an array of them).
static void LayStd140(Compiler& compiler, uint32_t typeId, bool rowMajor, uint32_t& size, uint32_t& alignment);

static void LayStruct140(Compiler& compiler, uint32_t typeId, uint32_t& size, uint32_t& alignment)
{
    const auto& type = compiler.get_type(typeId);
    uint32_t offset = 0;
    alignment = 16;
    for (uint32_t i = 0; i < (uint32_t)type.member_types.size(); i++)
    {
        bool rowMajor = compiler.has_member_decoration(typeId, i, spv::DecorationRowMajor);
        uint32_t memberSize = 0;
        uint32_t memberAlignment = 0;
        LayStd140(compiler, type.member_types[i], rowMajor, memberSize, memberAlignment);

        if (compiler.get_type(type.member_types[i]).columns > 1)
            compiler.set_member_decoration(typeId, i, spv::DecorationMatrixStride, 16);

        offset = RoundUp(offset, memberAlignment);
        compiler.set_member_decoration(typeId, i, spv::DecorationOffset, offset);
        offset += memberSize;
    }
    size = RoundUp(offset, 16);
}

static void LayStd140(Compiler& compiler, uint32_t typeId, bool rowMajor, uint32_t& size, uint32_t& alignment)
{
    const auto& type = compiler.get_type(typeId);

    if (!type.array.empty())
    {
        // The outermost dimension is the last; the element is the type inside it.
        uint32_t elementSize = 0;
        uint32_t elementAlignment = 0;
        LayStd140(compiler, type.parent_type, rowMajor, elementSize, elementAlignment);

        uint32_t stride = RoundUp(elementSize, 16);
        compiler.set_decoration(typeId, spv::DecorationArrayStride, stride);

        uint32_t length = type.array_size_literal.back() ? type.array.back() : compiler.get_constant(type.array.back()).scalar();
        size = stride * length;
        alignment = 16;
        return;
    }

    if (type.basetype == SPIRType::Struct)
    {
        LayStruct140(compiler, typeId, size, alignment);
        return;
    }

    uint32_t component = type.width / 8;
    if (type.columns > 1)
    {
        // An array of its columns, or rows when row major, each padded to 16 bytes.
        size = 16 * (rowMajor ? type.vecsize : type.columns);
        alignment = 16;
        return;
    }

    size = component * type.vecsize;
    alignment = (type.vecsize == 1) ? component : (type.vecsize == 2 ? component * 2 : component * 4);
}

static void LayBuffersStd140(Compiler& compiler)
{
    for (const auto& buffer : compiler.get_shader_resources().uniform_buffers)
    {
        uint32_t size = 0;
        uint32_t alignment = 0;
        LayStruct140(compiler, buffer.base_type_id, size, alignment);
    }
}

// Uniform blocks are named type_<name>, as DXC names them, so manifests made either way
// name the same blocks the same (the engine looks for type_TENWebSmaa).
static void NameBlocks(Compiler& compiler)
{
    for (const auto& buffer : compiler.get_shader_resources().uniform_buffers)
    {
        std::string name = compiler.get_name(buffer.base_type_id);
        if (name.rfind("type_", 0) != 0)
            compiler.set_name(buffer.base_type_id, "type_" + name);
    }
}

static void NameBySemantic(Compiler& compiler, int stage)
{
    auto resources = compiler.get_shader_resources();
    auto name = [&](const SmallVector<Resource>& variables, const std::string& prefix)
    {
        for (const auto& variable : variables)
        {
            std::string semantic = compiler.get_decoration_string(variable.id, spv::DecorationHlslSemanticGOOGLE);
            if (semantic.empty())
                continue;
            std::transform(semantic.begin(), semantic.end(), semantic.begin(), ::toupper);
            // A semantic without an index has index 0 in Direct3D: a pixel shader's TEXCOORD is
            // a vertex shader's TEXCOORD0, so both stages get the same name.
            if (prefix == "tenweb_var_" && !std::isdigit((unsigned char)semantic.back()))
                semantic += "0";
            compiler.set_name(variable.id, prefix + semantic);
        }
    };

    if (stage == 0)
    {
        name(resources.stage_inputs, "in_var_");
        name(resources.stage_outputs, "tenweb_var_");
    }
    else
    {
        name(resources.stage_inputs, "tenweb_var_");
        name(resources.stage_outputs, "out_var_");
    }
}

// GLSL ES wants integer varyings flat, which HLSL leaves implicit.
static void FlatIntegerVaryings(Compiler& compiler, int stage)
{
    auto resources = compiler.get_shader_resources();
    const auto& varyings = (stage == 0) ? resources.stage_outputs : resources.stage_inputs;
    for (const auto& variable : varyings)
    {
        auto type = compiler.get_type(variable.base_type_id).basetype;
        if (type == SPIRType::Int || type == SPIRType::UInt || type == SPIRType::Boolean)
            compiler.set_decoration(variable.id, spv::DecorationFlat);
    }
}

static std::string Reflect(
const std::vector<uint32_t>& spirv, int stage, bool std140)
{
    CompilerReflection reflection(spirv);
    NameBySemantic(reflection, stage);
    NameBlocks(reflection);
    if (std140)
        LayBuffersStd140(reflection);
    reflection.set_format("json");
    return reflection.compile();
}

static bool Initialized = false;

extern "C"
{

// Compiles a stage (0 vertex, 1 pixel) of an HLSL file. The preamble comes before the file
// (defines). Registers b, t, s and u get the given binding shifts. Returns JSON:
// {"ok", "log", "glsl", "dx": reflection as Direct3D packs, "gl": reflection by std140}.
EMSCRIPTEN_KEEPALIVE const char* tenshaderc_compile(const char* path, int stage, const char* entry, const char* preamble,
                                                    int bShift, int tShift, int sShift, int uShift)
{
    if (!Initialized)
    {
        glslang::InitializeProcess();
        Initialized = true;
    }

    fs::path found;
    std::string source;
    if (!FindFile(path, found) || !ReadFile(found, source))
        return Result("{\"ok\":false,\"log\":" + JsonString(std::string("File not found: ") + path) + "}");

    auto language = (stage == 0) ? EShLangVertex : EShLangFragment;
    glslang::TShader shader(language);
    const char* strings[] = { source.c_str() };
    const int lengths[] = { (int)source.size() };
    std::string name = found.string();
    const char* names[] = { name.c_str() };
    shader.setStringsWithLengthsAndNames(strings, lengths, names, 1);

    // D3DCOMPILE_PACK_MATRIX_ROW_MAJOR, as the engine compiles its shaders on Windows.
    std::string fullPreamble = std::string("#pragma pack_matrix(row_major)\n") + preamble;
    shader.setPreamble(fullPreamble.c_str());
    shader.setEntryPoint(entry);
    shader.setSourceEntryPoint(entry);
    shader.setEnvInput(glslang::EShSourceHlsl, language, glslang::EShClientVulkan, 100);
    shader.setEnvClient(glslang::EShClientVulkan, glslang::EShTargetVulkan_1_0);
    shader.setEnvTarget(glslang::EShTargetSpv, glslang::EShTargetSpv_1_0);
    shader.setEnvTargetHlslFunctionality1();
    shader.setHlslIoMapping(true);
    shader.setAutoMapLocations(true);
    shader.setAutoMapBindings(true);
    shader.setShiftBinding(glslang::EResUbo, bShift);
    shader.setShiftBinding(glslang::EResTexture, tShift);
    shader.setShiftBinding(glslang::EResSampler, sShift);
    shader.setShiftBinding(glslang::EResUav, uShift);

    auto messages = (EShMessages)(EShMsgSpvRules | EShMsgVulkanRules | EShMsgReadHlsl | EShMsgHlslOffsets | EShMsgHlslLegalization);
    Includer includer;
    if (!shader.parse(GetDefaultResources(), 100, false, messages, includer))
        return Result("{\"ok\":false,\"log\":" + JsonString(std::string(shader.getInfoLog()) + shader.getInfoDebugLog()) + "}");

    glslang::TProgram program;
    program.addShader(&shader);
    if (!program.link(messages) || !program.mapIO())
        return Result("{\"ok\":false,\"log\":" + JsonString(std::string(program.getInfoLog()) + program.getInfoDebugLog()) + "}");

    std::vector<uint32_t> spirv;
    spv::SpvBuildLogger logger;
    glslang::SpvOptions options;
    // Legalizes HLSL (inlining, copies of textures removed), as DXC does.
    options.disableOptimizer = false;
    glslang::GlslangToSpv(*program.getIntermediate(language), spirv, &logger, &options);

    try
    {
        std::string dx = Reflect(spirv, stage, false);
        std::string gl = Reflect(spirv, stage, true);

        CompilerGLSL glsl(spirv);
        NameBySemantic(glsl, stage);
        NameBlocks(glsl);
        FlatIntegerVaryings(glsl, stage);
        LayBuffersStd140(glsl);

        auto glslOptions = glsl.get_common_options();
        glslOptions.es = true;
        glslOptions.version = 300;
        if (stage == 0)
        {
            glslOptions.vertex.fixup_clipspace = true;
            glslOptions.vertex.flip_vert_y = true;
        }
        glsl.set_common_options(glslOptions);

        auto active = glsl.get_active_interface_variables();
        glsl.set_enabled_interface_variables(std::move(active));

        // As SPIRV-Cross's command line does: textures read without a sampler get a dummy one.
        glsl.build_dummy_sampler_for_combined_images();
        glsl.build_combined_image_samplers();
        for (const auto& remap : glsl.get_combined_image_samplers())
        {
            glsl.set_name(remap.combined_id, "SPIRV_Cross_Combined" + glsl.get_name(remap.image_id) + glsl.get_name(remap.sampler_id));
        }

        std::string text = glsl.compile();
        return Result("{\"ok\":true,\"log\":" + JsonString(logger.getAllMessages()) + ",\"glsl\":" + JsonString(text) +
                      ",\"dx\":" + dx + ",\"gl\":" + gl + "}");
    }
    catch (const std::exception& error)
    {
        return Result("{\"ok\":false,\"log\":" + JsonString(std::string("SPIRV-Cross: ") + error.what()) + "}");
    }
}

// Checks GLSL ES 3.00 of a stage (0 vertex, 1 pixel). Returns JSON: {"ok", "log"}.
EMSCRIPTEN_KEEPALIVE const char* tenshaderc_validate(const char* glsl, int stage)
{
    if (!Initialized)
    {
        glslang::InitializeProcess();
        Initialized = true;
    }

    auto language = (stage == 0) ? EShLangVertex : EShLangFragment;
    glslang::TShader shader(language);
    const char* strings[] = { glsl };
    shader.setStrings(strings, 1);
    bool ok = shader.parse(GetDefaultResources(), 300, EEsProfile, false, false, EShMsgDefault);
    return Result(std::string("{\"ok\":") + (ok ? "true" : "false") + ",\"log\":" + JsonString(shader.getInfoLog()) + "}");
}

EMSCRIPTEN_KEEPALIVE void tenshaderc_free(const char* result)
{
    free((void*)result);
}

}
