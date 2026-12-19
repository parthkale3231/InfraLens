import type { Db } from "mongodb";

export interface ResourceIndexMigrationReport {
  dryRun: boolean;
  collectionExists: boolean;
  legacyDocumentsMissingSource: number;
  backfilledCount: number;
  legacyUnconditionalIndexName: string | null;
  partialManualIndexPresent: boolean;
  partialManualIndexCreated: boolean;
  partialCloudIndexPresent: boolean;
  partialCloudIndexCreated: boolean;
  legacyIndexDropped: boolean;
}

interface MongoIndexInfo {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
}

function isLegacyManualUniqueIndex(index: MongoIndexInfo): boolean {
  const key = index.key ?? {};
  const matchesKey =
    key["ownerId"] === 1 &&
    key["environment"] === 1 &&
    key["normalizedName"] === 1 &&
    Object.keys(key).length === 3;

  return (
    matchesKey &&
    index.unique === true &&
    index.partialFilterExpression === undefined
  );
}

function isPartialManualUniqueIndex(index: MongoIndexInfo): boolean {
  const key = index.key ?? {};
  const matchesKey =
    key["ownerId"] === 1 &&
    key["environment"] === 1 &&
    key["normalizedName"] === 1 &&
    Object.keys(key).length === 3;

  return (
    matchesKey &&
    index.unique === true &&
    index.partialFilterExpression?.["source"] === "MANUAL"
  );
}

function isPartialCloudIdentityIndex(index: MongoIndexInfo): boolean {
  const key = index.key ?? {};
  return (
    key["ownerId"] === 1 &&
    key["provider"] === 1 &&
    key["cloudAccountId"] === 1 &&
    key["cloudScope"] === 1 &&
    key["type"] === 1 &&
    key["externalResourceId"] === 1 &&
    Object.keys(key).length === 6 &&
    index.unique === true &&
    index.partialFilterExpression?.["source"] === "CLOUD_IMPORT"
  );
}

/**
 * Safely migrates the MongoDB `resources` collection from the legacy unconditional
 * `{ ownerId, environment, normalizedName }` unique index to source-scoped partial
 * unique indexes so manual resources retain strict name uniqueness while cloud-imported
 * resources enforce stable cloud identity uniqueness.
 *
 * Non-destructive rules:
 * - Never modifies production data automatically at app startup.
 * - Supports `dryRun: true` inspection with zero writes or DDL operations.
 * - Backfills `source: "MANUAL"` on legacy documents and builds the new partial manual
 *   unique index BEFORE dropping the legacy unconditional index.
 */
export async function migrateResourceCloudIndexes(
  db: Db,
  options: { dryRun: boolean },
): Promise<ResourceIndexMigrationReport> {
  const collections = await db.listCollections({ name: "resources" }).toArray();
  if (collections.length === 0) {
    return {
      dryRun: options.dryRun,
      collectionExists: false,
      legacyDocumentsMissingSource: 0,
      backfilledCount: 0,
      legacyUnconditionalIndexName: null,
      partialManualIndexPresent: false,
      partialManualIndexCreated: false,
      partialCloudIndexPresent: false,
      partialCloudIndexCreated: false,
      legacyIndexDropped: false,
    };
  }

  const collection = db.collection("resources");
  const legacyDocumentsMissingSource = await collection.countDocuments({
    source: { $exists: false },
  });

  const existingIndexes = (await collection.indexes()) as MongoIndexInfo[];
  const legacyIdx = existingIndexes.find(isLegacyManualUniqueIndex);
  let partialManualPresent = existingIndexes.some(isPartialManualUniqueIndex);
  let partialCloudPresent = existingIndexes.some(isPartialCloudIdentityIndex);

  if (options.dryRun) {
    return {
      dryRun: true,
      collectionExists: true,
      legacyDocumentsMissingSource,
      backfilledCount: 0,
      legacyUnconditionalIndexName: legacyIdx?.name ?? null,
      partialManualIndexPresent: partialManualPresent,
      partialManualIndexCreated: false,
      partialCloudIndexPresent: partialCloudPresent,
      partialCloudIndexCreated: false,
      legacyIndexDropped: false,
    };
  }

  let backfilledCount = 0;
  if (legacyDocumentsMissingSource > 0) {
    const backfillRes = await collection.updateMany(
      { source: { $exists: false } },
      { $set: { source: "MANUAL" } },
    );
    backfilledCount = backfillRes.modifiedCount;
  }

  let partialManualCreated = false;
  if (!partialManualPresent) {
    await collection.createIndex(
      { ownerId: 1, environment: 1, normalizedName: 1 },
      {
        name: "resource_manual_unique_name",
        unique: true,
        partialFilterExpression: { source: "MANUAL" },
      },
    );
    partialManualPresent = true;
    partialManualCreated = true;
  }

  let partialCloudCreated = false;
  if (!partialCloudPresent) {
    await collection.createIndex(
      {
        ownerId: 1,
        provider: 1,
        cloudAccountId: 1,
        cloudScope: 1,
        type: 1,
        externalResourceId: 1,
      },
      {
        name: "resource_cloud_import_unique_identity",
        unique: true,
        partialFilterExpression: { source: "CLOUD_IMPORT" },
      },
    );
    partialCloudPresent = true;
    partialCloudCreated = true;
  }

  let legacyIndexDropped = false;
  const remainingLegacyDocs = await collection.countDocuments({
    source: { $exists: false },
  });
  if (legacyIdx?.name && remainingLegacyDocs === 0 && partialManualPresent) {
    await collection.dropIndex(legacyIdx.name);
    legacyIndexDropped = true;
  }

  return {
    dryRun: false,
    collectionExists: true,
    legacyDocumentsMissingSource,
    backfilledCount,
    legacyUnconditionalIndexName: legacyIdx?.name ?? null,
    partialManualIndexPresent: partialManualPresent,
    partialManualIndexCreated: partialManualCreated,
    partialCloudIndexPresent: partialCloudPresent,
    partialCloudIndexCreated: partialCloudCreated,
    legacyIndexDropped,
  };
}

