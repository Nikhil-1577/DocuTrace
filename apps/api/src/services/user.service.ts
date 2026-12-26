import type { SafeUser } from '@docutrace/shared';
import { MongoServerError, ObjectId, type Db } from 'mongodb';
import { getUsersCollection, type UserDocument } from '../database/collections.js';
import { ErrorCode } from '@docutrace/shared';
import { AppError } from '../utils/errors.js';

export function toSafeUser(user: UserDocument): SafeUser {
  return {
    id: user._id.toHexString(),
    email: user.email,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function findUserByEmail(db: Db, email: string): Promise<UserDocument | null> {
  const normalized = email.trim().toLowerCase();
  return getUsersCollection(db).findOne({ email: normalized });
}

export async function findUserById(db: Db, userId: string): Promise<UserDocument | null> {
  if (!ObjectId.isValid(userId)) {
    return null;
  }
  return getUsersCollection(db).findOne({ _id: new ObjectId(userId) });
}

export async function createUser(
  db: Db,
  params: { email: string; passwordHash: string },
): Promise<UserDocument> {
  const now = new Date();
  const doc: UserDocument = {
    _id: new ObjectId(),
    email: params.email.trim().toLowerCase(),
    passwordHash: params.passwordHash,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await getUsersCollection(db).insertOne(doc);
    return doc;
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) {
      throw new AppError({
        statusCode: 409,
        code: ErrorCode.EMAIL_ALREADY_EXISTS,
        message: 'An account with this email address already exists.',
        cause: err,
      });
    }
    throw err;
  }
}

