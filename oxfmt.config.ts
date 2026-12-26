import { defineConfig } from "oxfmt";

export const ignorePatterns = [
  ".github/**",
  "built/**",
  "src/handlers/index.ts",
  "src/ui/popularity.json",
  "test/resources/**",
  "src/handlers/xtencode/潤慭湩.ts",
];

export default defineConfig({ ignorePatterns });
