import { z } from 'zod';
import { parentEmail } from '../auth/parent-credentials.js';
import { SqliteDatabase } from '../database/sqlite-database.js';

const demoProfiles = [
  { id: '19247ae4-d9ba-41af-8220-ab6e868b04bb', displayName: 'Demo Child A' },
  { id: '83ea5126-eb52-49ba-83ab-e31b11cd66a6', displayName: 'Demo Child B' },
] as const;

export function seedDemoChildren(
  database: SqliteDatabase,
  emails: string[],
): string[] {
  const parsed = z.tuple([parentEmail, parentEmail]).safeParse(emails);
  if (!parsed.success || parsed.data[0] === parsed.data[1]) {
    throw new Error('Provide exactly two distinct parent email addresses.');
  }

  return database.transaction(() => {
    const { connection } = database;
    const findParent = connection.prepare(
      'SELECT id FROM parents WHERE email = ?',
    );
    const findProfile = connection.prepare(
      'SELECT parent_id FROM child_profiles WHERE id = ?',
    );
    const createProfile = connection.prepare(`
      INSERT INTO child_profiles (id, parent_id, display_name) VALUES (?, ?, ?)
    `);

    return demoProfiles.map(({ id, displayName }, index) => {
      const parent = findParent.get(parsed.data[index]);
      if (!parent || typeof parent.id !== 'string') {
        throw new Error(
          `Register parent ${index === 0 ? 'A' : 'B'} before seeding.`,
        );
      }

      const existing = findProfile.get(id);
      if (existing && existing.parent_id !== parent.id) {
        throw new Error(
          'A demo child profile is already assigned to a different parent.',
        );
      }
      if (!existing) {
        createProfile.run(id, parent.id, displayName);
      }
      return id;
    });
  });
}
