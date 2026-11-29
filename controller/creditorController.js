import database from '../service/database.js';

const creditorFields = `id, company_name, tax_invoice_number, amount, DATE_FORMAT(due_date, '%Y-%m-%d') AS due_date, paid_at`;
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseAmount(value) {
    if (typeof value !== 'string') return null;
    const amount = value.trim();
    if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(amount)) return null;
    const digits = amount.replace(/,/g, '');
    const [whole, fraction = ''] = digits.split('.');
    if (whole.length > 10 || Number(digits) <= 0) return null;
    return `${Number(whole)}.${fraction.padEnd(2, '0')}`;
}

function parseDueDate(value) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const [, day, month, year] = match;
    // Interpret two-digit Buddhist Era years within Gregorian 2000–2099.
    const shortYear = Number(year);
    const fullYear = (shortYear >= 43 ? 2500 : 2600) + shortYear - 543;
    const date = new Date(Date.UTC(fullYear, Number(month) - 1, Number(day)));
    const iso = `${fullYear}-${month}-${day}`;
    return date.toISOString().startsWith(`${iso}T`) ? iso : null;
}

function parseCreditorId(value) {
    const id = Number(value);
    return /^\d+$/.test(value) && id >= 1 && id <= 4294967295 ? id : null;
}

export async function listCreditors(_req, res) {
    try {
        const [items] = await database.query(`SELECT ${creditorFields} FROM creditors ORDER BY due_date, id`);
        return res.json({ items });
    } catch (error) {
        console.error('Error listing creditors:', error);
        return res.status(500).json({ detail: 'โหลดรายการเจ้าหนี้ไม่สำเร็จ' });
    }
}

export async function createCreditor(req, res) {
    const { company_name, tax_invoice_number, amount, due_date, request_id } = req.body || {};
    const company = typeof company_name === 'string' ? company_name.trim().replace(/\s+/g, ' ') : '';
    const invoiceNumber = typeof tax_invoice_number === 'string' ? tax_invoice_number.trim() || null : null;
    const normalizedAmount = parseAmount(amount);
    const dueDate = parseDueDate(due_date);

    if (!company || company.length > 255) {
        return res.status(400).json({ detail: 'กรุณาระบุชื่อบริษัทเจ้าหนี้ไม่เกิน 255 ตัวอักษร' });
    }
    if ((tax_invoice_number != null && typeof tax_invoice_number !== 'string') || invoiceNumber?.length > 255) {
        return res.status(400).json({ detail: 'กรุณาระบุเลขที่ใบกำกับภาษีเป็นข้อความไม่เกิน 255 ตัวอักษร' });
    }
    if (!normalizedAmount) {
        return res.status(400).json({ detail: 'กรุณากรอกจำนวนเงินระหว่าง 0.01 ถึง 9,999,999,999.99 บาท โดยใช้ทศนิยมไม่เกิน 2 ตำแหน่ง' });
    }
    if (!dueDate) {
        return res.status(400).json({ detail: 'กรุณากรอกวันครบกำหนดที่ถูกต้องในรูปแบบ DD/MM/YY โดยใช้ปี พ.ศ. สองหลัก' });
    }
    if (typeof request_id !== 'string' || !requestIdPattern.test(request_id)) {
        return res.status(400).json({ detail: 'รหัสการบันทึกไม่ถูกต้อง' });
    }

    const createdBy = req.user.userId;
    try {
        try {
            const [result] = await database.query(
                `INSERT INTO creditors (company_name, tax_invoice_number, amount, due_date, created_by, request_id)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [company, invoiceNumber, normalizedAmount, dueDate, createdBy, request_id]
            );
            return res.status(201).json({ item: {
                id: result.insertId,
                company_name: company,
                tax_invoice_number: invoiceNumber,
                amount: normalizedAmount,
                due_date: dueDate,
                paid_at: null,
            } });
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
        }

        // A retry can arrive after the original insert committed but its response was lost.
        const [[item]] = await database.query(
            `SELECT ${creditorFields} FROM creditors WHERE created_by = ? AND request_id = ?`,
            [createdBy, request_id]
        );
        if (item?.company_name === company && item.tax_invoice_number === invoiceNumber &&
            item.amount === normalizedAmount && item.due_date === dueDate) {
            return res.json({ item });
        }
        return res.status(409).json({ detail: 'รายการก่อนหน้าถูกบันทึกแล้ว กรุณาตรวจรายการก่อนเพิ่มอีกครั้ง' });
    } catch (error) {
        console.error('Error creating creditor:', error);
        return res.status(500).json({ detail: 'บันทึกรายการเจ้าหนี้ไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function markCreditorPaid(req, res) {
    const id = parseCreditorId(req.params.id);
    if (id === null) {
        return res.status(400).json({ detail: 'รหัสรายการเจ้าหนี้ไม่ถูกต้อง' });
    }

    try {
        await database.query(
            'UPDATE creditors SET paid_at = UTC_TIMESTAMP(3), paid_by = ? WHERE id = ? AND paid_at IS NULL',
            [req.user.userId, id]
        );
        const [[item]] = await database.query(`SELECT ${creditorFields} FROM creditors WHERE id = ?`, [id]);
        if (!item) return res.status(404).json({ detail: 'ไม่พบรายการเจ้าหนี้' });
        return res.json({ item });
    } catch (error) {
        console.error('Error recording creditor payment:', error);
        return res.status(500).json({ detail: 'บันทึกสถานะการจ่ายไม่สำเร็จ กรุณาลองใหม่' });
    }
}

export async function deleteCreditor(req, res) {
    const id = parseCreditorId(req.params.id);
    if (id === null) {
        return res.status(400).json({ detail: 'รหัสรายการเจ้าหนี้ไม่ถูกต้อง' });
    }

    try {
        await database.query('DELETE FROM creditors WHERE id = ?', [id]);
        return res.status(204).end();
    } catch (error) {
        console.error('Error deleting creditor:', error);
        return res.status(500).json({ detail: 'ลบรายการเจ้าหนี้ไม่สำเร็จ กรุณาลองใหม่' });
    }
}
