import { readFile } from 'node:fs/promises';
import database from '../service/database.js';

try {
    const sql = await readFile(new URL('./creditors_migration.sql', import.meta.url), 'utf8');
    await database.query(sql);

    const [columns] = await database.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'creditors' AND COLUMN_NAME = 'tax_invoice_number'`);
    if (!columns.length) {
        try {
            await database.query('ALTER TABLE creditors ADD COLUMN tax_invoice_number VARCHAR(255) DEFAULT NULL');
        } catch (error) {
            if (error.code !== 'ER_DUP_FIELDNAME') throw error;
        }
    }

    console.log('Creditors migration completed.');
} catch (error) {
    console.error('Creditors migration failed:', error.message);
    process.exitCode = 1;
} finally {
    await database.pool.end();
}
