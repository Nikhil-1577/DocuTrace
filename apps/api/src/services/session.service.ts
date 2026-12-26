import { ObjectId, type Db } from 'mongodb';
import { getSessionsCollection, type SessionDocument } from '../database/collections.js';
import { hashRefreshToken } from '../utils/crypto.js';

export async function createSession(
  db: Db,
  params: {
    sessionId: ObjectId;
    userId: ObjectId;
    familyId: string;
    refreshToken: string;
    expiresAt: Date;
  },
): Promise<SessionDocument> {
  const doc: SessionDocument = {
    _id: params.sessionId,
    userId: params.userId,
    familyId: params.familyId,
    refreshTokenHash: hashRefreshToken(params.refreshToken),
    expiresAt: params.expiresAt,
    revokedAt: null,
    replacedBySessionId: null,
    createdAt: new Date(),
  };
  await getSessionsCollection(db).insertOne(doc);
  return doc;
}

export async function findSessionByTokenHash(
  db: Db,
  refreshToken: string,
): Promise<SessionDocument | null> {
  const tokenHash = hashRefreshToken(refreshToken);
  return getSessionsCollection(db).findOne({ refreshTokenHash: tokenHash });
}

/**
 * Atomically revoke an active session so concurrent refresh attempts
 * cannot both rotate the same token.
 */
export async function revokeSessionForRotation(
  db: Db,
  params: { sessionId: ObjectId; replacedBySessionId: ObjectId },
): Promise<boolean> {
  const now = new Date();
  const result = await getSessionsCollection(db).updateOne(
    {
      _id: params.sessionId,
      revokedAt: null,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        revokedAt: now,
        replacedBySessionId: params.replacedBySessionId,
      },
    },
  );
  return result.modifiedCount === 1;
}

export async function revokeSessionById(db: Db, sessionId: ObjectId): Promise<void> {
  await getSessionsCollection(db).updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function revokeSessionByToken(db: Db, refreshToken: string): Promise<void> {
  const tokenHash = hashRefreshToken(refreshToken);
  await getSessionsCollection(db).updateOne(
    { refreshTokenHash: tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function revokeSessionFamily(db: Db, familyId: string): Promise<number> {
  const result = await getSessionsCollection(db).updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  return result.modifiedCount;
}

