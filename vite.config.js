import { defineConfig, normalizePath } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import preact from "@preact/preset-vite";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import securityHeaders from "./src/securityHeaders.cjs";
import handlerSizes from "./scripts/handlerSizes.js";

// optional requirement -> handlers that need it
const optionalHandlers = {
  clang: ["clang"],
};

const excludedHandlers = Object.entries(optionalHandlers)
  .filter(
    ([name]) =>
      process.env.IS_DESKTOP === "true" || !existsSync(new URL(`./built/${name}`, import.meta.url)),
  )
  .flatMap(([, handlers]) => handlers);
const handlersDir = new URL("./src/handlers/", import.meta.url);
const excludedHandlerFiles = excludedHandlers.map((name) =>
  normalizePath(fileURLToPath(new URL(name + ".ts", handlersDir))),
);

const excludeHandlers = {
  name: "exclude-handlers",
  enforce: "pre",
  load(id) {
    return excludedHandlerFiles.includes(id) ? "export {};" : null;
  },
};

export default defineConfig({
  define: { __EXCLUDED_HANDLERS__: JSON.stringify(excludedHandlers) },
  server: { headers: securityHeaders, watch: { ignored: ["**/.cache/**"] } },
  preview: { headers: securityHeaders },
  publicDir: "public",
  optimizeDeps: {
    include: ["turbowarp-packager", "turbowarp-unpackager"],
    exclude: ["@sqlite.org/sqlite-wasm", "@bokuweb/zstd-wasm"],
  },
  base: "./",
  worker: {
    format: "es",
    plugins: () => [excludeHandlers],
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      "turbowarp-packager": fileURLToPath(
        new URL("./built/turbowarp-packager/packager.js", import.meta.url),
      ),
      "turbowarp-unpackager": fileURLToPath(
        new URL("./built/turbowarp-unpackager/unpackager.js", import.meta.url),
      ),
      built: fileURLToPath(new URL("./built", import.meta.url)),
    },
  },
  plugins: [
    excludeHandlers,
    handlerSizes(),
    viteStaticCopy({
      targets: [
        {
          src: "built/espeakng.js/js/espeakng.worker.js",
          dest: "external/espeakng.js/",
        },
        {
          src: "built/espeakng.js/js/espeakng.worker.data",
          dest: "external/espeakng.js/",
        },
        {
          src: "node_modules/pdfjs-dist/{standard_fonts,cmaps,wasm}",
          dest: "external/pdfjs/",
        },
        {
          src: "built/typst-assets/files/fonts/*",
          dest: "external/typst/",
        },
        {
          src: "built/gopherjs/compile.js",
          dest: "external/gopherjs",
        },
        {
          src: "built/gopherjs/pkg",
          dest: "external/gopherjs",
        },
      ],
    }),
    preact({
      prefreshEnabled: false,
      reactAliasesEnabled: true,
    }),
  ],
});
