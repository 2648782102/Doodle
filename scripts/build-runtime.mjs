import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  logLevel: "warning",
};

const nativeExternals = [
  "fastify",
  "@fastify/static",
  "ws",
  "@resvg/resvg-js",
];

await build({
  ...common,
  entryPoints: ["packages/server/src/main.ts"],
  outfile: "packages/server/dist/main.js",
  external: nativeExternals,
});

await build({
  ...common,
  entryPoints: ["packages/mcp/src/index.ts"],
  outfile: "packages/mcp/dist/index.js",
  external: ["@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*"],
});

await build({
  ...common,
  entryPoints: ["packages/cli/src/main.ts"],
  outfile: "packages/cli/dist/main.js",
  external: nativeExternals,
});
