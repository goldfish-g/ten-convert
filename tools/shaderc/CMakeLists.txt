# The shader compiler of the converter, for the browser (see tenshaderc.cpp).
#
#   emcmake cmake -S . -B <build> -G Ninja -DGLSLANG_SOURCE=<glslang> -DSPIRV_CROSS_SOURCE=<SPIRV-Cross>
cmake_minimum_required(VERSION 3.24)
project(tenshaderc CXX)

set(GLSLANG_SOURCE "" CACHE PATH "glslang source (15.1.0, with SPIRV-Tools and SPIRV-Headers of its known_good.json in External)")
set(SPIRV_CROSS_SOURCE "" CACHE PATH "SPIRV-Cross source (vulkan-sdk-1.4.363.0)")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# SPIRV-Cross reports errors as exceptions.
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -fwasm-exceptions")

set(ENABLE_GLSLANG_BINARIES OFF CACHE BOOL "" FORCE)
set(ENABLE_HLSL ON CACHE BOOL "" FORCE)
# HLSL is legalized by SPIRV-Tools, as DXC does: functions taking textures are inlined,
# so textures are read from the resources themselves, which GLSL needs.
set(ENABLE_OPT ON CACHE BOOL "" FORCE)
set(ENABLE_SPVREMAPPER OFF CACHE BOOL "" FORCE)
set(ENABLE_PCH OFF CACHE BOOL "" FORCE)
set(BUILD_EXTERNAL ON CACHE BOOL "" FORCE)
set(SPIRV_SKIP_TESTS ON CACHE BOOL "" FORCE)
set(SPIRV_SKIP_EXECUTABLES ON CACHE BOOL "" FORCE)
set(SPIRV_WERROR OFF CACHE BOOL "" FORCE)
set(SKIP_SPIRV_TOOLS_INSTALL ON CACHE BOOL "" FORCE)
set(GLSLANG_TESTS OFF CACHE BOOL "" FORCE)
set(GLSLANG_ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
add_subdirectory("${GLSLANG_SOURCE}" glslang EXCLUDE_FROM_ALL)

set(SPIRV_CROSS_CLI OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_TESTS OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_HLSL OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_MSL OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_CPP OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_C_API OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_UTIL OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_GLSL ON CACHE BOOL "" FORCE)
set(SPIRV_CROSS_ENABLE_REFLECT ON CACHE BOOL "" FORCE)
set(SPIRV_CROSS_SHARED OFF CACHE BOOL "" FORCE)
set(SPIRV_CROSS_STATIC ON CACHE BOOL "" FORCE)
set(SPIRV_CROSS_SKIP_INSTALL ON CACHE BOOL "" FORCE)
add_subdirectory("${SPIRV_CROSS_SOURCE}" spirv-cross EXCLUDE_FROM_ALL)

add_executable(tenshaderc tenshaderc.cpp)
set_target_properties(tenshaderc PROPERTIES SUFFIX ".mjs")
target_include_directories(tenshaderc PRIVATE "${GLSLANG_SOURCE}" "${SPIRV_CROSS_SOURCE}")
# glslang declares its HLSL settings only with this, which it defines for its own targets.
target_compile_definitions(tenshaderc PRIVATE ENABLE_HLSL)
target_link_libraries(tenshaderc PRIVATE glslang glslang-default-resource-limits
    spirv-cross-reflect spirv-cross-glsl spirv-cross-core)
target_link_options(tenshaderc PRIVATE
    -O3
    -fwasm-exceptions
    -sMODULARIZE
    -sEXPORT_ES6
    -sEXPORT_NAME=createTenShaderc
    -sENVIRONMENT=web,worker,node
    -sALLOW_MEMORY_GROWTH
    -sSTACK_SIZE=2MB
    -sFORCE_FILESYSTEM
    -sEXPORTED_FUNCTIONS=_tenshaderc_compile,_tenshaderc_validate,_tenshaderc_free
    -sEXPORTED_RUNTIME_METHODS=FS,ccall,UTF8ToString)
