import { MongoClient, type Db } from 'mongodb';
import type { Logger } from 'pino';

let client: MongoClient | null = null;
let database: Db | null = null;

function extractDatabaseName(uri: string): string | undefined {
  try {
    const parsed = new URL(uri);
    const pathname = parsed.pathname.replace(/^\//, '').trim();
    return pathname.length > 0 ? decodeURIComponent(pathname) : undefined;
  } catch {
    return undefined;
  }
}

export async function connectDatabase(uri: string, log: Logger): Promise<Db> {
  if (client && database) {
    return database;
  }

  const nextClient = new MongoClient(uri, {
    maxPoolSize: 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });

  try {
    await nextClient.connect();
    const dbName = extractDatabaseName(uri) ?? 'docutrace';
    const nextDb = nextClient.db(dbName);
    await nextDb.command({ ping: 1 });

    client = nextClient;
    database = nextDb;

    log.info({ database: dbName }, 'MongoDB connection established');
    return nextDb;
  } catch (err) {
    await nextClient.close().catch(() => undefined);
    log.error({ err }, 'Failed to connect to MongoDB');
    throw err;
  }
}

export function getDatabase(): Db {
  if (!database) {
    throw new Error('Database has not been initialized. Call connectDatabase() first.');
  }
  return database;
}

export function getMongoClient(): MongoClient | null {
  return client;
}

export async function pingDatabase(): Promise<boolean> {
  if (!database) {
    return false;
  }
  try {
    await database.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDatabase(log?: Logger): Promise<void> {
  if (!client) {
    return;
  }
  const activeClient = client;
  client = null;
  database = null;
  try {
    await activeClient.close();
    log?.info('MongoDB connection closed gracefully');
  } catch (err) {
    log?.error({ err }, 'Error while closing MongoDB connection');
    throw err;
  }
}

