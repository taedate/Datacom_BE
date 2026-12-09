import database from '../service/database.js';

try {
    const [columns] = await database.query("SHOW COLUMNS FROM caseRepair LIKE 'warrantySourceCaseId'");
    if (!columns.length) {
        try {
            await database.query('ALTER TABLE caseRepair ADD COLUMN warrantySourceCaseId VARCHAR(255) DEFAULT NULL');
        } catch (error) {
            if (error.code !== 'ER_DUP_FIELDNAME') throw error;
        }
    }
    console.log('Repair warranty column is ready.');
} catch (error) {
    console.error('Repair warranty migration failed:', error.message);
    process.exitCode = 1;
} finally {
    await database.pool.end();
}
