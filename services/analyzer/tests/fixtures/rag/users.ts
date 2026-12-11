import type { Db } from "./db";

export interface User {
  id: string;
  email: string | null;
}

export type UserId = User["id"];

export async function findUser(db: Db, id: UserId): Promise<User | undefined> {
  return db.users.get(id);
}

export abstract class Repository<T> {
  protected abstract table: string;

  count(): number {
    return 0;
  }
}

export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

function* ids(users: User[]): Generator<string> {
  for (const u of users) yield u.id;
}
