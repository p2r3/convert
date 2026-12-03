import { spawnSync } from "child_process";
import { closeSync, openSync } from "fs";
import { cp, mkdir, rm } from "fs/promises";
import { join } from "path";

const OUT_DIR = process.env.OUT_DIR!;
const REQS_DIR = process.env.REQUIREMENTS_DIR!;

function runGzip(outFile: string, input: string | Buffer): void {
  const isFile = typeof input === "string";
  const outFd = openSync(outFile, "w");
  const inFd = isFile ? openSync(input, "r") : null;
  try {
    const res = spawnSync("gzip", ["-9n"], {
      input: isFile ? undefined : input,
      stdio: [inFd ?? "pipe", outFd, "inherit"],
    });
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(`gzip exited with code ${res.status}`);
  } finally {
    if (inFd !== null) closeSync(inFd);
    closeSync(outFd);
  }
}

function pack(dir: string, outFile: string, paths: string[] = ["."]): void {
  const tar = spawnSync(
    "tar",
    [
      "-C",
      dir,
      "--sort=name",
      "--mtime=@0",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "--dereference",
      "--mode=a+rX,u+w,go-w",
      "--format=gnu",
      "-cf",
      "-",
      ...paths,
    ],
    { maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  );
  if (tar.error) throw tar.error;
  if (tar.status !== 0) throw new Error(`tar exited with code ${tar.status}`);

  runGzip(outFile, tar.stdout);
}

await mkdir(OUT_DIR, { recursive: true });

const wasmSysrootDir = join(OUT_DIR, "sysroot-wasm32-wasip1");
const rustcDir = join(OUT_DIR, "rustc");
const rustSrcDir = join(OUT_DIR, "rust-src");

await cp(join(REQS_DIR, "rustc-wasm"), rustcDir, { recursive: true });
await cp(join(REQS_DIR, "rust-src"), rustSrcDir, { recursive: true });
await cp(join(REQS_DIR, "sysroot-wasm32-wasip1"), wasmSysrootDir, { recursive: true });

runGzip(join(OUT_DIR, "rustc_opt.wasm.gz"), join(rustcDir, "rustc_opt.wasm"));

pack(rustSrcDir, join(OUT_DIR, "rust-src.tar.gz"), ["."]);
pack(wasmSysrootDir, join(OUT_DIR, "sysroot-wasm32-wasip1.tar.gz"), ["."]);

await Promise.all([
  rm(rustcDir, { recursive: true, force: true }),
  rm(rustSrcDir, { recursive: true, force: true }),
  rm(wasmSysrootDir, { recursive: true, force: true }),
]);
