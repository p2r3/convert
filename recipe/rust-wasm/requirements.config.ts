import type { RequirementsConfig } from "scripts/build/types";

const BASE_RELEASE_URL = "https://github.com/oligamiq/rust_wasm/releases/download/v0.2.1-release";

export default [
  {
    name: "rustc-wasm",
    url: `${BASE_RELEASE_URL}/rustc_opt.wasm.tar.gz`,
    hash: ["sha256", "07f4f72c1a2a52f58fc527b906b62c9d921e295795280e635fb581c9c63c904b"],
  },

  {
    name: "sysroot-wasm32-wasip1",
    url: `${BASE_RELEASE_URL}/wasm32-wasip1.tar.gz`,
    hash: ["sha256", "a660c3c68ce778d9842646c8921cfa81ad316f5568c7896e7dc5dd50c6d8d0f4"],
  },
] satisfies RequirementsConfig;
