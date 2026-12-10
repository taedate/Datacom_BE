import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export async function addSectionViewOnlyColumn(connection) {
    const [columns] = await connection.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'document_sections' AND COLUMN_NAME = 'is_view_only'`);
    if (columns.length) return false;

    try {
        await connection.query('ALTER TABLE document_sections ADD COLUMN is_view_only TINYINT(1) NOT NULL DEFAULT 0');
        return true;
    } catch (error) {
        if (error.code === 'ER_DUP_FIELDNAME') return false;
        throw error;
    }
}

async function main() {
    dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
    const connection = await mysql.createConnection({
        host: process.env.DBHOST || 'localhost', user: process.env.DBUSER,
        password: process.env.DBPWD, database: process.env.DB, port: process.env.DBPORT || 3306,
    });
    try {
        const added = await addSectionViewOnlyColumn(connection);
        console.log(added ? 'Added document_sections.is_view_only.' : 'document_sections.is_view_only already exists.');
    } finally {
        await connection.end();
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { console.error('Section view-only migration failed:', error.message); process.exitCode = 1; });
}
