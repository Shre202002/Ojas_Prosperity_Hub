import { MongoClient, type Db, type Collection, type Document } from 'mongodb';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || 'ojas_prosperity_hub';

if (!uri && process.env.NODE_ENV === 'production') {
  throw new Error('MONGODB_URI is required in production.');
}

declare global {
  // eslint-disable-next-line no-var
  var __sjaplMongoClient: MongoClient | undefined;
  // eslint-disable-next-line no-var
  var __sjaplMongoDb: Db | undefined;
}

export async function getMongoDb(): Promise<Db> {
  if (!uri) throw new Error('MONGODB_URI is not configured.');
  if (!global.__sjaplMongoClient) global.__sjaplMongoClient = new MongoClient(uri);
  if (!global.__sjaplMongoDb) {
    await global.__sjaplMongoClient.connect();
    global.__sjaplMongoDb = global.__sjaplMongoClient.db(dbName);
  }
  return global.__sjaplMongoDb;
}

export async function getMongoClient(): Promise<MongoClient> {
  await getMongoDb();
  return global.__sjaplMongoClient!;
}

export async function collection<T extends Document = Document>(name: string): Promise<Collection<T>> {
  return (await getMongoDb()).collection<T>(name);
}

const isConflict = (e: any) => e?.code === 112 || e?.errorLabels?.includes?.('TransientTransactionError') || /Write conflict/i.test(String(e?.message || ''));
/** Many requests touching the same member at once make MongoDB answer "write conflict"; wait a random moment and try again. */
export async function retryConflicts<T>(work: () => Promise<T>, tries = 10): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await work(); } catch (e: any) {
      if (!isConflict(e) || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 30 * i + Math.random() * 150 * i));
    }
  }
}
/** A client session whose withTransaction() retries write conflicts. */
export async function startRetrySession() {
  const session = (await getMongoClient()).startSession();
  const original = session.withTransaction.bind(session);
  session.withTransaction = ((fn: any, options?: any) => retryConflicts(() => original(fn, options))) as typeof session.withTransaction;
  return session;
}
