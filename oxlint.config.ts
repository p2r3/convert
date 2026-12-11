import { defineConfig } from "oxlint";
import { ignorePatterns } from "./oxfmt.config.ts";

export default defineConfig({
  ignorePatterns,
  options: { typeAware: true },
  categories: {
    correctness: "deny",
    suspicious: "deny",
  },
  rules: {
    "eslint/no-underscore-dangle": "allow",
    "eslint/no-shadow": "allow",
    "eslint/no-new": "allow",
    "no-unused-vars": [
      "warn",
      {
        varsIgnorePattern: "^_",
        argsIgnorePattern: "^_|^(inputFormat|outputFormat)$",
        fix: { imports: "safe-fix" },
      },
    ],
  },
  overrides: [
    {
      files: ["src/**"],
      rules: { "eslint/no-console": ["error", { allow: ["debug", "log", "warn", "error"] }] },
    },
    {
      // handlers log through ctx.log so the user sees it too, see docs/HANDLERS.md
      files: ["src/handlers/**"],
      excludeFiles: ["src/handlers/index.ts"],
      rules: { "eslint/no-console": "error" },
    },
  ],
});
