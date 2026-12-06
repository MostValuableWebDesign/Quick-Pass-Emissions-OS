import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
export default defineConfig([
  ...next,
  ...ts,
  globalIgnores([
    "work/**",
    "outputs/**",
    ".next/**",
    ".next-e2e-*/**",
    ".next-workspace-check-*/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
