import "./build.mjs";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { migrateDatabase } from "./database.mjs";

const assets = await mkdtemp(join(tmpdir(), "realms-preview-"));
let runtime;
async function close() {
  await runtime?.dispose();
  await rm(assets, { recursive: true, force: true });
}

try {
  await cp("dist", assets, { recursive: true });
  const script = await readFile(join(assets, "_worker.js"), "utf8");
  runtime = new Miniflare({
    modules: true, script,
    compatibilityDate: "2026-08-06",
    assets: {
      directory: assets, binding: "ASSETS",
      routerConfig: { has_user_worker: true, static_routing: { user_worker: ["/api/*"] } }
    },
    d1Databases: ["REALMS_DB"],
    host: "0.0.0.0",
    port: Number(process.env.PORT || 3000)
  });
  await migrateDatabase(await runtime.getD1Database("REALMS_DB"));
  console.log(`REALMS preview is listening on ${await runtime.ready}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => {
    await close();
    process.exit();
  });
} catch (error) {
  await close();
  throw error;
}
