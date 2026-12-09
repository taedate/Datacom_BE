import { getRepairDateInBangkok } from './repairRecord.js';

const eligibleStatuses = new Set(['ซ่อมเสร็จ', 'ส่งมอบ']);
const missingSerials = new Set(['', '-', 'N/A', 'ไม่มี', 'ไม่ระบุ']);

export function normalizeRepairSerial(serial) {
    return typeof serial === 'string' ? serial.trim().toUpperCase() : '';
}

export function parseRepairDate(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T]\d{2}:)/);
    const thai = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:$|\s)/);
    if (!iso && !thai) return null;
    const [, y, m, d] = iso || [null, thai[3], thai[2], thai[1]];
    const year = Number(y) > 2400 ? Number(y) - 543 : Number(y);
    const month = Number(m);
    const day = Number(d);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date.toISOString().slice(0, 10);
}

function addThreeMonths(date) {
    const [year, month, day] = date.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, month + 3, 0)).getUTCDate();
    return new Date(Date.UTC(year, month + 2, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

export function getRepairWarranty(row, serial, receivedOn, currentCase) {
    const normalizedSerial = normalizeRepairSerial(serial);
    if (!row || missingSerials.has(normalizedSerial) || normalizeRepairSerial(row.caseSN) !== normalizedSerial ||
        row.warrantySourceCaseId || !eligibleStatuses.has(row.caseStatus)) return null;
    if (currentCase && (row.caseId === currentCase.caseId ||
        (row.created_at && currentCase.created_at && row.created_at > currentCase.created_at))) return null;

    const startsOn = parseRepairDate(row.dateDelivered) || parseRepairDate(row.dateComplete);
    if (!startsOn || !receivedOn || receivedOn < startsOn) return null;
    const expiresOn = addThreeMonths(startsOn);
    if (receivedOn > expiresOn) return null;
    return { sourceCaseId: row.caseId, startsOn, expiresOn };
}

export async function findRepairWarranty(database, serial, datePickUp, currentCase) {
    const normalizedSerial = normalizeRepairSerial(serial);
    const receivedOn = datePickUp ? parseRepairDate(datePickUp) : getRepairDateInBangkok();
    if (missingSerials.has(normalizedSerial) || !receivedOn) return null;
    const [rows] = await database.query(`SELECT caseId, caseSN, caseStatus, dateDelivered, dateComplete, warrantySourceCaseId, created_at
        FROM caseRepair
        WHERE BINARY UPPER(TRIM(caseSN)) = BINARY ? AND warrantySourceCaseId IS NULL AND caseStatus IN (?, ?)`,
    [normalizedSerial, ...eligibleStatuses]);

    return rows.map(row => getRepairWarranty(row, normalizedSerial, receivedOn, currentCase)).filter(Boolean)
        .sort((a, b) => b.startsOn.localeCompare(a.startsOn) || b.sourceCaseId.localeCompare(a.sourceCaseId))[0] ?? null;
}
