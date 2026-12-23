// InvDSP Optional Headless Native LLVM-JIT Faust Worker (MIT License)
// Compiles stereo Faust DSP programs once via libfaust LLVM-JIT and renders
// arbitrary parameter trials over a lightweight line-delimited stdin/stdout protocol.
//
// Protocol (stdin -> stdout JSON lines):
//   PING
//   LOAD_FX <base64_faust_code> <base64_pcm16_stereo_or_dash>
//   SET_PARAM <base64_address> <float_value>
//   PLAY_FX <start_sample> <duration_samples>
//   RENDER <frames>
//   QUIT

#include <faust/dsp/llvm-dsp.h>
#include <faust/gui/APIUI.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <memory>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

namespace {

static const char kB64Table[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::string b64Encode(const uint8_t* data, size_t len) {
  std::string out;
  out.reserve(((len + 2) / 3) * 4);
  for (size_t i = 0; i < len; i += 3) {
    uint32_t v = uint32_t(data[i]) << 16;
    if (i + 1 < len) v |= uint32_t(data[i + 1]) << 8;
    if (i + 2 < len) v |= uint32_t(data[i + 2]);
    out.push_back(kB64Table[(v >> 18) & 63]);
    out.push_back(kB64Table[(v >> 12) & 63]);
    out.push_back(i + 1 < len ? kB64Table[(v >> 6) & 63] : '=');
    out.push_back(i + 2 < len ? kB64Table[v & 63] : '=');
  }
  return out;
}

std::vector<uint8_t> b64Decode(const std::string& in) {
  static int8_t dec[256];
  static bool init = false;
  if (!init) {
    std::memset(dec, -1, sizeof(dec));
    for (int i = 0; i < 64; ++i) dec[uint8_t(kB64Table[i])] = int8_t(i);
    init = true;
  }
  std::vector<uint8_t> out;
  out.reserve((in.size() * 3) / 4);
  uint32_t val = 0;
  int valb = -8;
  for (unsigned char c : in) {
    if (c == '=') break;
    int8_t d = dec[c];
    if (d < 0) continue;
    val = (val << 6) + uint32_t(d);
    valb += 6;
    if (valb >= 0) {
      out.push_back(uint8_t((val >> valb) & 0xFF));
      valb -= 8;
    }
  }
  return out;
}

std::string jsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"':  out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(char(c));
        }
    }
  }
  return out;
}

void emitError(const std::string& msg) {
  std::cout << "{\"ok\":false,\"error\":\"" << jsonEscape(msg) << "\"}\n"
            << std::flush;
}

struct EngineState {
  int sampleRate = 48000;
  std::string faustLibDir;
  llvm_dsp_factory* factory = nullptr;
  llvm_dsp* dsp = nullptr;
  std::unique_ptr<APIUI> ui;
  std::unordered_map<std::string, float> paramValues;
  std::vector<float> clipL;
  std::vector<float> clipR;
  int64_t clipStart = 0;
  int64_t clipEnd = 0;
  int64_t cursor = 0;

  void clearDsp() {
    if (dsp) {
      delete dsp;
      dsp = nullptr;
    }
    if (factory) {
      deleteDSPFactory(factory);
      factory = nullptr;
    }
    ui.reset();
    paramValues.clear();
  }

  ~EngineState() { clearDsp(); }
};

}  // namespace

int main(int argc, char** argv) {
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);

  EngineState st;
  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    if (a == "--sample-rate" && i + 1 < argc) {
      st.sampleRate = std::max(8000, std::stoi(argv[++i]));
    } else if (a == "--faust-lib" && i + 1 < argc) {
      st.faustLibDir = argv[++i];
    }
  }

  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    std::istringstream iss(line);
    std::string cmd;
    iss >> cmd;

    if (cmd == "PING") {
      std::cout << "{\"ok\":true,\"backend\":\"native-llvm-jit\",\"sampleRate\":"
                << st.sampleRate << "}\n"
                << std::flush;
      continue;
    }

    if (cmd == "QUIT") {
      std::cout << "{\"ok\":true}\n" << std::flush;
      break;
    }

    if (cmd == "LOAD_FX") {
      std::string codeB64, pcmB64;
      iss >> codeB64 >> pcmB64;
      auto codeBytes = b64Decode(codeB64);
      std::string code(codeBytes.begin(), codeBytes.end());

      st.clearDsp();
      st.clipL.clear();
      st.clipR.clear();
      if (!pcmB64.empty() && pcmB64 != "-") {
        auto pcmBytes = b64Decode(pcmB64);
        size_t frames = pcmBytes.size() / 4;
        st.clipL.resize(frames);
        st.clipR.resize(frames);
        const auto* samples = reinterpret_cast<const int16_t*>(pcmBytes.data());
        for (size_t i = 0; i < frames; ++i) {
          st.clipL[i] = float(samples[i * 2]) / 32768.0f;
          st.clipR[i] = float(samples[i * 2 + 1]) / 32768.0f;
        }
      }

      std::vector<const char*> faustArgv;
      faustArgv.push_back("-ftz");
      faustArgv.push_back("2");
      if (!st.faustLibDir.empty()) {
        faustArgv.push_back("-I");
        faustArgv.push_back(st.faustLibDir.c_str());
      }

      std::string errMsg;
      st.factory = createDSPFactoryFromString(
          "Effect", code, int(faustArgv.size()), faustArgv.data(), "", errMsg, 1);
      if (!st.factory) {
        emitError(errMsg.empty() ? "Faust LLVM-JIT compilation failed." : errMsg);
        continue;
      }

      st.dsp = st.factory->createDSPInstance();
      if (!st.dsp) {
        st.clearDsp();
        emitError("Failed to instantiate LLVM-JIT DSP instance.");
        continue;
      }
      if (st.dsp->getNumInputs() != 2 || st.dsp->getNumOutputs() != 2) {
        std::ostringstream oss;
        oss << "Effect needs stereo input and output (got "
            << st.dsp->getNumInputs() << " in, " << st.dsp->getNumOutputs()
            << " out).";
        st.clearDsp();
        emitError(oss.str());
        continue;
      }

      st.dsp->init(st.sampleRate);
      st.ui = std::make_unique<APIUI>();
      st.dsp->buildUserInterface(st.ui.get());

      std::ostringstream oss;
      oss << "{\"ok\":true,\"parameters\":[";
      int nParams = st.ui->getParamsCount();
      for (int p = 0; p < nParams; ++p) {
        std::string addr = st.ui->getParamAddress(p);
        std::string label = st.ui->getParamLabel(p);
        float initVal = float(st.ui->getParamInit(p));
        float minVal = float(st.ui->getParamMin(p));
        float maxVal = float(st.ui->getParamMax(p));
        float stepVal = float(st.ui->getParamStep(p));
        st.paramValues[addr] = initVal;
        if (p > 0) oss << ",";
        oss << "{\"device\":\"effect\",\"label\":\"" << jsonEscape(label)
            << "\",\"address\":\"" << jsonEscape(addr) << "\",\"min\":" << minVal
            << ",\"max\":" << maxVal << ",\"init\":" << initVal
            << ",\"step\":" << stepVal << "}";
      }
      oss << "]}\n";
      std::cout << oss.str() << std::flush;
      continue;
    }

    if (cmd == "SET_PARAM") {
      if (!st.dsp || !st.ui) {
        emitError("No DSP loaded.");
        continue;
      }
      std::string addrB64;
      float val = 0.0f;
      iss >> addrB64 >> val;
      auto addrBytes = b64Decode(addrB64);
      std::string addr(addrBytes.begin(), addrBytes.end());
      st.paramValues[addr] = val;
      int idx = st.ui->getParamIndex(addr.c_str());
      if (idx >= 0) st.ui->setParamValue(idx, val);
      std::cout << "{\"ok\":true}\n" << std::flush;
      continue;
    }

    if (cmd == "PLAY_FX") {
      if (!st.dsp || !st.ui) {
        emitError("No DSP loaded.");
        continue;
      }
      int64_t startSample = 0, durSamples = int64_t(st.clipL.size());
      iss >> startSample >> durSamples;
      st.dsp->instanceClear();
      for (const auto& kv : st.paramValues) {
        int idx = st.ui->getParamIndex(kv.first.c_str());
        if (idx >= 0) st.ui->setParamValue(idx, kv.second);
      }
      st.clipStart = startSample;
      st.clipEnd = startSample + durSamples;
      st.cursor = 0;
      std::cout << "{\"ok\":true}\n" << std::flush;
      continue;
    }

    if (cmd == "RENDER") {
      if (!st.dsp) {
        emitError("No DSP loaded.");
        continue;
      }
      int totalFrames = 0;
      iss >> totalFrames;
      totalFrames = std::max(0, totalFrames);

      constexpr int kBlock = 128;
      float inL[kBlock], inR[kBlock], outL[kBlock], outR[kBlock];
      float* inPtrs[2] = {inL, inR};
      float* outPtrs[2] = {outL, outR};

      std::vector<float> interleaved(size_t(totalFrames) * 2, 0.0f);
      int written = 0;
      while (written < totalFrames) {
        int n = std::min(kBlock, totalFrames - written);
        for (int i = 0; i < n; ++i) {
          int64_t t = st.cursor + i;
          if (t >= st.clipStart && t < st.clipEnd) {
            int64_t idx = t - st.clipStart;
            if (idx >= 0 && size_t(idx) < st.clipL.size()) {
              inL[i] = st.clipL[size_t(idx)];
              inR[i] = st.clipR[size_t(idx)];
            } else {
              inL[i] = inR[i] = 0.0f;
            }
          } else {
            inL[i] = inR[i] = 0.0f;
          }
        }
        st.dsp->compute(n, inPtrs, outPtrs);
        for (int i = 0; i < n; ++i) {
          interleaved[size_t(written + i) * 2] = outL[i];
          interleaved[size_t(written + i) * 2 + 1] = outR[i];
        }
        written += n;
        st.cursor += n;
      }

      std::string b64 = b64Encode(
          reinterpret_cast<const uint8_t*>(interleaved.data()),
          interleaved.size() * sizeof(float));
      std::cout << "{\"ok\":true,\"pcm_f32_b64\":\"" << b64 << "\"}\n"
                << std::flush;
      continue;
    }

    emitError("Unknown command: " + cmd);
  }
  return 0;
}
