import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const outDir = process.env.OUT_DIR!;
const playgroundDir = join(process.cwd(), "playground");
// it needs the js files in public
await mkdir(outDir, { recursive: true });
await cp(join(playgroundDir, "compile.js"), join(outDir, "compile.js"));
await cp(join(playgroundDir, "pkg"), join(outDir, "pkg"), { recursive: true });
