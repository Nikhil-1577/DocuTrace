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
    maxPoolSize: 10,
    minPoolSize: 1,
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

    log.info({ database: dbName }, 'Worker connected to MongoDB');
    return nextDb;
  } catch (err) {
    await nextClient.close().catch(() => undefined);
    log.error({ err }, 'Worker failed to connect to MongoDB');
    throw err;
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
    log?.info('Worker MongoDB connection closed gracefully');
  } catch (err) {
    log?.error({ err }, 'Error while closing worker MongoDB connection');
    throw err;
  }
}

