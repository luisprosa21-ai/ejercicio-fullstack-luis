import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDatabase } from './drizzle.js';

/** Aplica las migraciones SQL generadas por drizzle-kit en ./drizzle. */
export async function runMigrations(url: string): Promise<void> {
  const { db, close } = createDatabase(url);
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  } finally {
    await close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL ?? 'postgres://reels:reels@localhost:5432/reels';
  await runMigrations(url);
  console.log('migraciones aplicadas');
}
