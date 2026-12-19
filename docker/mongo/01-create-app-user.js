// Initializes the least-privilege application database user when the MongoDB volume is empty.
const appDbName = process.env.MONGODB_DB_NAME;
const appUser = process.env.MONGO_APP_USERNAME;
const appPassword = process.env.MONGO_APP_PASSWORD;

if (!appDbName || !appUser || !appPassword) {
  throw new Error(
    "Missing required environment variables: MONGODB_DB_NAME, MONGO_APP_USERNAME, or MONGO_APP_PASSWORD",
  );
}

const targetDb = db.getSiblingDB(appDbName);
const existingUser = targetDb.getUser(appUser);

if (!existingUser) {
  targetDb.createUser({
    user: appUser,
    pwd: appPassword,
    roles: [{ role: "readWrite", db: appDbName }],
  });
}
