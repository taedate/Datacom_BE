import database from '../service/database.js';

const pendingDebtor = `(
    (d.is_borrow = 0 AND d.current_status = 'DELIVERY_NOTE')
    OR (d.is_borrow = 1
        AND (d.borrow_status IS NULL OR d.borrow_status IN ('', 'WAIT_REQUISITION'))
        AND COALESCE(d.current_status, '') NOT IN ('CANCELLED', 'RECEIPT')
        AND NOT EXISTS (
            SELECT 1 FROM documents issued
            WHERE issued.from_borrow_id = d.id AND issued.is_borrow = 0
                AND issued.current_status IN ('DELIVERY_NOTE', 'RECEIPT')
        ))
)`;
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const utcTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const missingDebtor = { detail: 'รายการนี้ไม่อยู่ในหน้าลูกหนี้แล้ว' };
const invalidRecordedAt = { detail: 'กรุณาระบุวันและเวลาที่ทวงให้ถูกต้อง' };
const missingFollowUp = { detail: 'ไม่พบประวัติการทวงครั้งนี้' };
const editableFollowUp = `document_id = ? AND id = CAST(? AS UNSIGNED)
    AND EXISTS (SELECT 1 FROM documents d WHERE d.id = debtor_follow_ups.document_id AND ${pendingDebtor})`;

function parseRecordedAt(value) {
    if (typeof value !== 'string' || !utcTimestampPattern.test(value) || value.slice(0, 4) < '1000') return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value ? date : null;
}

function validFollowUpId(id) {
    return /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
}

async function readFollowUps(id) {
    const [rows] = await database.query(`
        SELECT f.id, f.recorded_at AS recordedAt
        FROM documents d
        LEFT JOIN debtor_follow_ups f ON f.document_id = d.id
        WHERE d.id = ? AND ${pendingDebtor}
        ORDER BY f.recorded_at DESC, f.id DESC
    `, [id]);
    if (!rows.length) return null;
    return rows[0].id === null ? [] : rows;
}

const debtorsPerPage = 10;
const debtorFields = `d.id,
    CASE WHEN d.is_borrow = 1 THEN 'borrow' ELSE 'delivery' END AS type,
    COALESCE(CASE WHEN d.is_borrow = 0 THEN NULLIF(TRIM(d.delivery_note_no), '') END,
             NULLIF(TRIM(d.quotation_id), ''), d.id) AS documentNumber,
    NULLIF(TRIM(d.quotation_id), '') AS quotationNumber,
    COALESCE(NULLIF(TRIM(d.item_group_name), ''), (
        SELECT GROUP_CONCAT(NULLIF(TRIM(ds.section_name), '') ORDER BY ds.sort_order, ds.id SEPARATOR ', ')
        FROM document_sections ds WHERE ds.document_id = d.id AND ds.is_view_only = 0
    )) AS workName,
    DATE_FORMAT(CASE
        WHEN d.is_borrow = 0 AND d.delivery_date >= '1900-01-01' THEN d.delivery_date
        WHEN d.issue_date >= '1900-01-01' THEN d.issue_date
        ELSE DATE(DATE_ADD(d.created_at, INTERVAL 7 HOUR))
    END, '%Y-%m-%d') AS documentDate,
    DATE_FORMAT(CASE WHEN d.due_date >= '1900-01-01' THEN d.due_date END, '%Y-%m-%d') AS dueDate,
    COALESCE((
        SELECT ROUND(SUM(di.quantity * di.unit_price), 2)
        FROM document_sections ds JOIN document_items di ON di.section_id = ds.id
        WHERE ds.document_id = d.id AND ds.is_view_only = 0 AND COALESCE(di.is_desc_only, 0) = 0
    ), 0) AS amount`;

function parseDebtorPage(query) {
    const { page, search = '', type = '', month = '', year = '' } = query;
    if (![page, search, type, month, year].every(value => typeof value === 'string') ||
        !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)) ||
        (type && !['delivery', 'borrow'].includes(type)) ||
        (month && !/^(0[1-9]|1[0-2])$/.test(month)) || (year && !/^\d{4}$/.test(year))) return null;

    return { page: Number(page), search: search.trim().replace(/\s+/gu, ' ').normalize('NFC').toLowerCase(), type, month, year };
}

async function readDebtorPage({ page, search, type, month, year }) {
    const filters = [];
    const params = [];
    if (type) {
        filters.push('type = ?');
        params.push(type);
    }
    if (month) {
        filters.push('SUBSTRING(documentDate, 6, 2) = ?');
        params.push(month);
    }
    if (year) {
        filters.push('LEFT(documentDate, 4) = ?');
        params.push(year);
    }
    if (search) {
        const columns = ['organizationName', 'documentNumber', 'quotationNumber', 'workName', 'id'];
        const matches = columns.map(column =>
            `LOCATE(?, CAST(LOWER(REGEXP_REPLACE(CONVERT(${column} USING utf8mb4) COLLATE utf8mb4_unicode_ci,
                '[[:space:]]+', ' ')) AS BINARY)) > 0`);
        filters.push(`(${matches.join(' OR ')})`);
        params.push(...columns.map(() => search));
    }

    // Rank whole organizations after filtering, then fetch follow-up summaries for the page.
    const [rows] = await database.query(`
        WITH debts AS (
            SELECT ${debtorFields},
                COALESCE(NULLIF(TRIM(REGEXP_REPLACE(CONVERT(d.customer_name USING utf8mb4), '[[:space:]]+', ' ')), ''),
                    'ไม่ระบุหน่วยงาน') AS organizationName
            FROM documents d
            WHERE ${pendingDebtor}
        ), filtered AS (
            SELECT debts.*,
                LOWER(organizationName) COLLATE utf8mb4_bin AS organizationKey,
                (${filters.join(' AND ') || 'TRUE'}) AS matchesFilter
            FROM debts
        ), totals AS (
            SELECT COALESCE(SUM(amount), 0) AS totalAmount,
                COALESCE(SUM(CASE WHEN matchesFilter THEN amount ELSE 0 END), 0) AS filteredAmount,
                COUNT(DISTINCT CASE WHEN matchesFilter THEN organizationKey END) AS organizationCount,
                GROUP_CONCAT(DISTINCT LEFT(documentDate, 4)) AS documentYears
            FROM filtered
        ), pagination AS (
            SELECT totals.*,
                GREATEST(1, LEAST(?, CEIL(organizationCount / ${debtorsPerPage}))) AS pageNumber
            FROM totals
        ), organizations AS (
            SELECT organizationKey, MIN(organizationName COLLATE utf8mb4_bin) AS organizationName
            FROM filtered WHERE matchesFilter
            GROUP BY organizationKey
        ), ranked AS (
            SELECT organizations.*,
                ROW_NUMBER() OVER (ORDER BY organizationName COLLATE utf8mb4_unicode_ci, organizationKey) AS position
            FROM organizations
        ), page_documents AS (
            SELECT f.id, f.type, f.documentNumber, f.quotationNumber, f.workName, f.documentDate, f.dueDate, f.amount,
                r.organizationKey, r.organizationName AS organization, r.position
            FROM pagination p
            JOIN ranked r ON r.position > (p.pageNumber - 1) * ${debtorsPerPage}
                AND r.position <= p.pageNumber * ${debtorsPerPage}
            JOIN filtered f ON f.organizationKey = r.organizationKey AND f.matchesFilter
        )
        SELECT p.*, d.id, d.type, d.documentNumber, d.quotationNumber, d.workName, d.documentDate, d.dueDate, d.amount,
            d.organizationKey, d.organization,
            (SELECT COUNT(*) FROM debtor_follow_ups WHERE document_id = d.id) AS followUpCount,
            (SELECT MAX(recorded_at) FROM debtor_follow_ups WHERE document_id = d.id) AS lastFollowUpAt
        FROM pagination p
        LEFT JOIN page_documents d ON TRUE
        ORDER BY d.position, d.documentDate IS NULL, d.documentDate, d.dueDate IS NULL, d.dueDate, d.id
    `, [...params, page]);

    const items = [];
    for (const { totalAmount, filteredAmount, documentYears, organizationCount, pageNumber, ...item } of rows) {
        if (item.id !== null) items.push(item);
    }
    const { totalAmount, filteredAmount, organizationCount, documentYears, pageNumber } = rows[0];
    return {
        items,
        totalAmount,
        filteredAmount,
        organizationCount: Number(organizationCount),
        documentYears: documentYears ? documentYears.split(',') : [],
        page: Number(pageNumber),
        pageSize: debtorsPerPage,
    };
}

export async function listDebtors(req, res) {
    try {
        if (req.query?.page !== undefined) {
            const pagination = parseDebtorPage(req.query);
            if (!pagination) return res.status(400).json({ detail: 'หน้าหรือตัวกรองลูกหนี้ไม่ถูกต้อง' });
            return res.json(await readDebtorPage(pagination));
        }

        const [items] = await database.query(`
            SELECT ${debtorFields}, TRIM(d.customer_name) AS organization,
                COALESCE(f.followUpCount, 0) AS followUpCount,
                f.lastFollowUpAt
            FROM documents d
            LEFT JOIN (
                SELECT document_id, COUNT(*) AS followUpCount, MAX(recorded_at) AS lastFollowUpAt
                FROM debtor_follow_ups
                GROUP BY document_id
            ) f ON f.document_id = d.id
            WHERE ${pendingDebtor}
            ORDER BY documentDate IS NULL, documentDate, d.id
        `);
        return res.json({ items });
    } catch (error) {
        console.error('Error listing debtors:', error);
        return res.status(500).json({ detail: 'โหลดรายการลูกหนี้ไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function listDebtorFollowUps(req, res) {
    try {
        const history = await readFollowUps(req.params.id);
        if (history === null) return res.status(404).json(missingDebtor);
        return res.json({ history });
    } catch (error) {
        console.error('Error loading debtor follow-ups:', error);
        return res.status(500).json({ detail: 'โหลดประวัติการทวงไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function recordDebtorFollowUp(req, res) {
    const { id } = req.params;
    const requestId = req.body?.request_id;
    const recordedAt = parseRecordedAt(req.body?.recorded_at);
    if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)) {
        return res.status(400).json({ detail: 'รหัสการบันทึกไม่ถูกต้อง' });
    }
    if (req.body?.recorded_at !== undefined && !recordedAt) return res.status(400).json(invalidRecordedAt);

    try {
        let status = 201;
        try {
            const [result] = await database.query(`
                INSERT INTO debtor_follow_ups (document_id, recorded_by, request_id, recorded_at)
                SELECT d.id, ?, ?, COALESCE(?, UTC_TIMESTAMP(3))
                FROM documents d
                WHERE d.id = ? AND ${pendingDebtor}
            `, [req.user.userId, requestId, recordedAt, id]);
            if (!result.affectedRows) return res.status(404).json(missingDebtor);
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
            status = 200;
        }

        const history = await readFollowUps(id);
        if (history === null) return res.status(404).json(missingDebtor);
        if (status === 200 && recordedAt) {
            const [[existing]] = await database.query(
                'SELECT recorded_at AS recordedAt FROM debtor_follow_ups WHERE document_id = ? AND request_id = ?',
                [id, requestId]
            );
            if (existing && existing.recordedAt.getTime() !== recordedAt.getTime()) {
                return res.status(409).json({ history, detail: 'บันทึกการทวงครั้งนี้ไว้แล้ว กดแก้ไขจากประวัติเพื่อเปลี่ยนวันเวลา' });
            }
        }
        return res.status(status).json({ history });
    } catch (error) {
        console.error('Error recording debtor follow-up:', error);
        return res.status(500).json({ detail: 'บันทึกการทวงไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function updateDebtorFollowUp(req, res) {
    const { id, followUpId } = req.params;
    const recordedAt = parseRecordedAt(req.body?.recorded_at);
    if (!validFollowUpId(followUpId)) return res.status(404).json(missingFollowUp);
    if (!recordedAt) return res.status(400).json(invalidRecordedAt);

    try {
        const [result] = await database.query(`
            UPDATE debtor_follow_ups SET recorded_at = ? WHERE ${editableFollowUp}
        `, [recordedAt, id, followUpId]);
        if (!result.affectedRows) return res.status(404).json(missingFollowUp);

        const history = await readFollowUps(id);
        if (history === null) return res.status(404).json(missingDebtor);
        return res.json({ history });
    } catch (error) {
        console.error('Error editing debtor follow-up:', error);
        return res.status(500).json({ detail: 'แก้ไขวันเวลาการทวงไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function deleteDebtorFollowUp(req, res) {
    const { id, followUpId } = req.params;
    if (!validFollowUpId(followUpId)) return res.status(404).json(missingFollowUp);

    try {
        await database.query(`DELETE FROM debtor_follow_ups WHERE ${editableFollowUp}`, [id, followUpId]);
        const history = await readFollowUps(id);
        if (history === null) return res.status(404).json(missingDebtor);
        return res.json({ history });
    } catch (error) {
        console.error('Error deleting debtor follow-up:', error);
        return res.status(500).json({ detail: 'ลบประวัติการทวงไม่สำเร็จ กรุณาลองใหม่' });
    }
}
