import fs from "node:fs/promises";
import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  logLevel: "warning",
};

const nativeExternals = ["fastify", "@fastify/static", "ws", "@resvg/resvg-js"];
const out = "packages/npm/dist";

await build({ ...common, entryPoints: ["packages/server/src/main.ts"], outfile: `${out}/server.js`, external: nativeExternals });
await build({
  ...common,
  entryPoints: ["packages/mcp/src/index.ts"],
  outfile: `${out}/mcp.js`,
  external: ["@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*"],
});
await build({ ...common, entryPoints: ["packages/cli/src/main.ts"], outfile: `${out}/cli.js`, external: nativeExternals });

// the web client is served as static files
await fs.rm("packages/npm/client", { recursive: true, force: true });
await fs.cp("packages/client/dist", "packages/npm/client", { recursive: true });
await fs.copyFile("README.md", "packages/npm/README.md");
await fs.copyFile("LICENSE", "packages/npm/LICENSE");

console.log("npm package ready at packages/npm");
