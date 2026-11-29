import { SqliteDatabase } from '../database/sqlite-database.js';
import { seedDemoChildren } from './seed-demo-children.js';

const database = new SqliteDatabase();
try {
  const [childA, childB] = seedDemoChildren(database, process.argv.slice(2));
  console.log(`Demo Child A ID: ${childA}\nDemo Child B ID: ${childB}`);
} finally {
  database.onModuleDestroy();
}
