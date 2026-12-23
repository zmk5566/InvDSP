cmake_minimum_required(VERSION 3.16)
project(invdsp_jit LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(FAUST_HINTS
  "${FAUST_ROOT}"
  "$ENV{FAUST_ROOT}"
  "/opt/homebrew"
  "/usr/local"
  "/usr"
)

find_path(FAUST_INCLUDE_DIR
  NAMES faust/dsp/llvm-dsp.h
  HINTS ${FAUST_HINTS}
  PATH_SUFFIXES include
)

find_library(FAUST_LIBRARY
  NAMES faust libfaust
  HINTS ${FAUST_HINTS}
  PATH_SUFFIXES lib lib64
)

if(NOT FAUST_INCLUDE_DIR OR NOT FAUST_LIBRARY)
  message(FATAL_ERROR
    "Could not find libfaust (faust/dsp/llvm-dsp.h + libfaust).\n"
    "Install Faust with LLVM support (e.g. `brew install faust` on macOS) "
    "or pass `-DFAUST_ROOT=/path/to/faust`."
  )
endif()

add_executable(invdsp_jit invdsp_jit.cpp)
target_include_directories(invdsp_jit PRIVATE "${FAUST_INCLUDE_DIR}")
target_link_libraries(invdsp_jit PRIVATE "${FAUST_LIBRARY}")
target_compile_options(invdsp_jit PRIVATE -O3)

message(STATUS "InvDSP Native JIT: include=${FAUST_INCLUDE_DIR}, lib=${FAUST_LIBRARY}")
