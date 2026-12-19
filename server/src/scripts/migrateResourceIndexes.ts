import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { migrateResourceCloudIndexes } from "../migrations/migrateResourceCloudIndexes.js";

async function run(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = !args.has("--apply");

  await connectDatabase();
  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("MongoDB handle is unavailable after connection");
    }

    const report = await migrateResourceCloudIndexes(db, { dryRun });
    console.log(
      JSON.stringify(
        {
          mode: dryRun ? "dry-run (no writes; pass --apply to execute)" : "applied",
          ...report,
        },
        null,
        2,
      ),
    );
  } finally {
    await disconnectDatabase();
  }
}

run().catch((err) => {
  console.error("Resource index migration failed:", err);
  process.exit(1);
});

