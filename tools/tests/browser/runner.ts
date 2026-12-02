import { testDatabase } from "./database-suite.ts";
import { testExtension } from "./extension-suite.ts";

const results: string[] = [];
console.info("Cinemetrics browser test started");
try {
  await testDatabase();
  results.push("IndexedDB transactions, isolation and persistence");
  console.info("Cinemetrics browser test verified IndexedDB");
  await testExtension();
  results.push("MV3 messaging, SPA lifecycle, profile resolution and options");
  console.log(`CINEMETRICS_BROWSER_RESULT:${encodeURIComponent(JSON.stringify({ results }))}`);
} catch (error) {
  const details = error instanceof Error ? error.stack ?? error.message : String(error);
  console.log(`CINEMETRICS_BROWSER_RESULT:${encodeURIComponent(JSON.stringify({ results, error: details }))}`);
}
