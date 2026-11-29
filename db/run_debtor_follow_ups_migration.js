import { readFile } from 'node:fs/promises';
import database from '../service/database.js';

try {
    const sql = await readFile(new URL('./debtor_follow_ups_migration.sql', import.meta.url), 'utf8');
    await database.query(sql);
    console.log('Debtor follow-up migration completed.');
} catch (error) {
    console.error('Debtor follow-up migration failed:', error.message);
    process.exitCode = 1;
} finally {
    await database.pool.end();
}
