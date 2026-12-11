// Test-only helper: in-memory MongoDB so model behaviour (unique indexes, upserts) is real.
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Analysis, Installation, Issue, Repo, User, mongoose } from '../models/index.js';

let server;

export async function startTestMongo() {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  await Promise.all([User.init(), Installation.init(), Repo.init(), Analysis.init(), Issue.init()]);
}

export async function clearTestMongo() {
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
}

export async function stopTestMongo() {
  await mongoose.disconnect();
  await server?.stop();
}
