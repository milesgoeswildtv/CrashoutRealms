import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const platform = new URL("../platform/", import.meta.url);
const output = new URL("../dist/", import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const asset of ["index.html", "app.css", "app.js", "_routes.json", "game", "services/realms-api.mjs"]) {
  await cp(new URL(asset, platform), new URL(asset, output), { recursive: true });
}
await build({
  entryPoints: ["server/worker.mjs"], bundle: true, platform: "browser", format: "esm",
  target: "es2022", outfile: "dist/_worker.js", legalComments: "linked"
});
await writeFile(new URL(".assetsignore", output), "/_worker.js\n/_routes.json\n");
