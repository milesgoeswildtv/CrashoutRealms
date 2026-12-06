import "./build.mjs";
import { Miniflare } from "miniflare";
import { migrateDatabase } from "./database.mjs";

const mf = new Miniflare({
  modules: [{ type: "ESModule", path: "dist/_worker.js" }],
  compatibilityDate: "2026-08-06",
  assets: { directory: "dist", binding: "ASSETS", routerConfig: { has_user_worker: true, static_routing: { user_worker: ["/api/*"] } } },
  d1Databases: ["REALMS_DB"],
  host: "0.0.0.0",
  port: Number(process.env.PORT || 3000)
});
await migrateDatabase(await mf.getD1Database("REALMS_DB"));
console.log(`REALMS preview is listening on ${await mf.ready}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => {
  await mf.dispose();
  process.exit();
});
