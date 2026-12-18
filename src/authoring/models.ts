/**
 * Local models offered by the AI pack creator (any other GGUF file or URL can be added), with
 * honest hardware requirements. Sizes are those of the Q4_K_M files; speed figures are rough
 * orders of magnitude for a pack of ~1,500 tokens, measured on typical hardware, not promises.
 */
export interface ModelPreset {
  id: string;
  name: string;
  /** Direct download (Hugging Face "resolve" URL of a single GGUF file). */
  url: string;
  file: string;
  /** Approximate download size in bytes. */
  bytes: number;
  minRamGb: number;
  recommendedRamGb: number;
  /** VRAM for running entirely on the GPU (less = partly on the CPU, slower). */
  gpuVramGb: number;
  speed: string;
  quality: string;
  recommended?: boolean;
  license: string;
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: "qwen2.5-coder-7b",
    name: "Qwen2.5-Coder 7B Instruct (Q4_K_M)",
    url: "https://huggingface.co/bartowski/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf",
    file: "Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf",
    bytes: 4_680_000_000,
    minRamGb: 8,
    recommendedRamGb: 16,
    gpuVramGb: 6,
    speed: "GPU (6 GB+): about 30–90 s per pack · CPU only: about 3–8 min",
    quality: "Recommended. Writes pieces, gamemodes, rulesets and simple triggers well; complex mechanics often need one or two automatic fixes or a refinement message.",
    recommended: true,
    license: "Apache-2.0",
  },
  {
    id: "qwen2.5-coder-3b",
    name: "Qwen2.5-Coder 3B Instruct (Q4_K_M)",
    url: "https://huggingface.co/bartowski/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf",
    file: "Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf",
    bytes: 1_930_000_000,
    minRamGb: 4,
    recommendedRamGb: 8,
    gpuVramGb: 3,
    speed: "GPU: about 15–40 s · CPU only: about 1–3 min",
    quality: "For modest computers. Fine for a new piece or a variant of an existing gamemode; unreliable for new mechanics (expect several fix attempts).",
    license: "Qwen Research (non-commercial)",
  },
  {
    id: "qwen2.5-coder-14b",
    name: "Qwen2.5-Coder 14B Instruct (Q4_K_M)",
    url: "https://huggingface.co/bartowski/Qwen2.5-Coder-14B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf",
    file: "Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf",
    bytes: 8_990_000_000,
    minRamGb: 16,
    recommendedRamGb: 32,
    gpuVramGb: 12,
    speed: "GPU (12 GB+): about 1–2 min · CPU only: about 10–20 min",
    quality: "Best results of the three, for powerful computers (a large GPU makes it practical).",
    license: "Apache-2.0",
  },
];

/** GPU acceleration packages for the local runtime (node-llama-cpp prebuilt binaries). */
export type Acceleration = "cpu" | "vulkan" | "cuda" | "metal";

/**
 * NVIDIA's CUDA libraries for node-llama-cpp's prebuilt CUDA binaries. Those binaries link cuBLAS
 * (and, on Linux, the CUDA runtime) dynamically and do not bring them: without the CUDA Toolkit the
 * CUDA backend cannot start (checked in the binaries' import tables: ggml-cuda.dll needs
 * cublas64_13.dll and cublasLt64_13.dll). These are NVIDIA's own redistributable wheels on PyPI
 * (free; NVIDIA's licence), pinned by version and SHA-256; only the libraries are extracted.
 */
export interface CudaLibWheel {
  name: string;
  url: string;
  sha256: string;
  bytes: number;
  /** Files in the wheel → their name in the app's CUDA library folder. */
  files: Record<string, string>;
}
export const CUDA_LIBS_LABEL = "NVIDIA cuBLAS 13.11 (CUDA 13)";
export function cudaLibWheels(platform: string, arch: string): CudaLibWheel[] | null {
  if (platform === "win32" && arch === "x64")
    return [
      {
        name: "nvidia-cublas 13.11.0.59",
        url: "https://files.pythonhosted.org/packages/a9/c8/1cffcc871945b15f841dc38b0667cc9c47581e355765f6a334e5718bdf5f/nvidia_cublas-13.11.0.59-py3-none-win_amd64.whl",
        sha256: "d588500dea1bbb55139862456cfb9d869c984ffd408a28f04351a47f19eec3b0",
        bytes: 382714188,
        files: { "nvidia/cu13/bin/x86_64/cublas64_13.dll": "cublas64_13.dll", "nvidia/cu13/bin/x86_64/cublasLt64_13.dll": "cublasLt64_13.dll" },
      },
    ];
  if (platform === "linux" && arch === "x64")
    return [
      {
        name: "nvidia-cublas 13.11.0.59",
        url: "https://files.pythonhosted.org/packages/04/00/2e4c5fea10635a4c722f5d6e6b854ab6846ece521c0f78c6fe873a84e937/nvidia_cublas-13.11.0.59-py3-none-manylinux1_x86_64.manylinux_2_5_x86_64.whl",
        sha256: "f174229685d908a1c98313d1ac6c9acb7e5072d6c8c3830c237deb8ea3789ad8",
        bytes: 401110711,
        files: { "nvidia/cu13/lib/libcublas.so.13": "libcublas.so.13", "nvidia/cu13/lib/libcublasLt.so.13": "libcublasLt.so.13" },
      },
      {
        name: "nvidia-cuda-runtime 13.5.76",
        url: "https://files.pythonhosted.org/packages/88/50/3e587a53bc63b696945a9d40b61c30d4bf96d811883fd84f0b745a3981ce/nvidia_cuda_runtime-13.5.76-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
        sha256: "9b23c3a1cfd00e47ab730c5f74c5ae75521feb803bf4e65b7870e8b6bbff5f13",
        bytes: 2510506,
        files: { "nvidia/cu13/lib/libcudart.so.13": "libcudart.so.13" },
      },
    ];
  return null;
}
export const NODE_LLAMA_CPP_VERSION = "3.22.4";

export const ACCELERATIONS: { id: Acceleration; label: string; detail: string; platforms: string[]; approxMb: number }[] = [
  { id: "vulkan", label: "Vulkan (any recent GPU)", detail: "NVIDIA, AMD and Intel graphics on Windows and Linux. Falls back to the CPU when no GPU works.", platforms: ["win32", "linux"], approxMb: 110 },
  { id: "cuda", label: "CUDA (NVIDIA)", detail: "Fastest on NVIDIA cards; the largest download (with NVIDIA's CUDA libraries, ≈ 370 MB more).", platforms: ["win32", "linux"], approxMb: 930 },
  { id: "metal", label: "Metal (Apple)", detail: "Apple Silicon Macs.", platforms: ["darwin"], approxMb: 20 },
  { id: "cpu", label: "CPU only", detail: "Works everywhere; slowest.", platforms: ["win32", "linux", "darwin"], approxMb: 40 },
];

/** npm packages to install for an acceleration on a platform (node-llama-cpp plus its binaries). */
export function runtimePackages(accel: Acceleration, platform: string, arch: string): string[] {
  const os = platform === "win32" ? "win" : platform === "darwin" ? "mac" : "linux";
  const v = NODE_LLAMA_CPP_VERSION;
  const base = os === "mac" && arch === "arm64" ? `mac-arm64-metal` : `${os}-${arch}`;
  const pkgs = [`node-llama-cpp@${v}`, `@node-llama-cpp/${base}@${v}`];
  if (accel === "vulkan" && os !== "mac") pkgs.push(`@node-llama-cpp/${os}-${arch}-vulkan@${v}`);
  if (accel === "cuda" && os !== "mac") pkgs.push(`@node-llama-cpp/${os}-${arch}-cuda@${v}`, `@node-llama-cpp/${os}-${arch}-cuda-ext@${v}`);
  return [...new Set(pkgs)];
}

/** Settings of the local AI (part of the app settings). */
export interface LocalAiSettings {
  backend: "builtin" | "server";
  /** Model file (in the models folder or an added file) for the built-in backend. */
  model: string;
  gpuLayers: "auto" | "max" | number;
  threads: number;
  contextSize: number;
  maxTokens: number;
  attempts: number;
  temperature: number;
  /** Plan before writing (one short extra answer that picks the reference sections). */
  plan: boolean;
  /** OpenAI-compatible local server (Ollama, LM Studio, llama.cpp server). */
  serverUrl: string;
  serverModel: string;
}

export const DEFAULT_LOCAL_AI: LocalAiSettings = {
  backend: "builtin",
  model: "",
  gpuLayers: "auto",
  threads: 0,
  contextSize: 16384,
  maxTokens: 4096,
  attempts: 4,
  temperature: 0.2,
  plan: true,
  serverUrl: "http://localhost:11434/v1",
  serverModel: "qwen2.5-coder:7b",
};
