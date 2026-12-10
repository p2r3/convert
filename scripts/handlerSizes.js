import { readFileSync } from "node:fs";
import { basename } from "node:path";

/**
 * Vite plugin that emits `handler-sizes.json`: bytes each handler downloads on first use
 * (its chunk, everything it imports statically or dynamically, and referenced assets like wasm),
 * minus what the entry already loads at startup.
 */
export default function handlerSizes() {
  const indexSource = readFileSync(new URL("../src/handlers/index.ts", import.meta.url), "utf8");
  const block = indexSource.slice(indexSource.indexOf("const HANDLERS"));
  const fileByHandler = {};
  for (const [, name, entry] of block
    .slice(0, block.indexOf("} as const"))
    .matchAll(/^\s*(\w+):\s*\{(.*)\},$/gm)) {
    fileByHandler[name] = entry.match(/from:\s*"\.\/([^"]+)"/)?.[1] ?? `${name}.ts`;
  }
  if (!Object.keys(fileByHandler).length)
    throw new Error("handler-sizes: found no handlers in src/handlers/index.ts");

  return {
    name: "handler-sizes",
    apply: "build",
    generateBundle(_, bundle) {
      const sizeOf = (fileName) => {
        const item = bundle[fileName];
        if (!item) return 0;
        return item.type === "chunk" ? Buffer.byteLength(item.code) : item.source.length;
      };

      const closure = (start, dynamic) => {
        const seen = new Set();
        const stack = [...start];
        while (stack.length) {
          const fileName = stack.pop();
          if (seen.has(fileName)) continue;
          seen.add(fileName);
          const item = bundle[fileName];
          if (item?.type !== "chunk") continue;
          stack.push(...item.imports);
          if (dynamic) stack.push(...item.dynamicImports);
          const meta = item.viteMetadata;
          if (meta) stack.push(...meta.importedAssets, ...meta.importedCss);
        }
        return seen;
      };

      const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
      const preloaded = closure(
        chunks.filter((c) => c.isEntry).map((c) => c.fileName),
        false,
      );
      const chunkByFile = new Map(
        chunks
          .filter((c) => c.facadeModuleId?.includes("/src/handlers/"))
          .map((c) => [basename(c.facadeModuleId), c.fileName]),
      );

      const sizes = {};
      for (const [handler, file] of Object.entries(fileByHandler)) {
        const chunk = chunkByFile.get(file);
        if (!chunk) continue;
        let bytes = 0;
        for (const fileName of closure([chunk], true)) {
          if (!preloaded.has(fileName)) bytes += sizeOf(fileName);
        }
        sizes[handler] = bytes;
      }

      this.emitFile({
        type: "asset",
        fileName: "handler-sizes.json",
        source: JSON.stringify(sizes),
      });
    },
  };
}
