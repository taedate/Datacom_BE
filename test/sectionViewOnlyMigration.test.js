import assert from 'node:assert/strict';
import test from 'node:test';
import { addSectionViewOnlyColumn } from '../db/run_section_view_only_migration.js';

test('the page migration defaults existing pages to included and can be rerun safely', async () => {
    const statements = [];
    const connection = { async query(sql) {
        statements.push(sql);
        return [statements.length > 2 ? [{ COLUMN_NAME: 'is_view_only' }] : []];
    } };

    assert.equal(await addSectionViewOnlyColumn(connection), true);
    assert.equal(await addSectionViewOnlyColumn(connection), false);
    assert.equal(statements.length, 3);
    assert.match(statements[1], /^ALTER TABLE document_sections ADD COLUMN is_view_only TINYINT\(1\) NOT NULL DEFAULT 0$/);
});
