import express from 'express';
import { deleteDebtorFollowUp, listDebtors, listDebtorFollowUps, recordDebtorFollowUp, updateDebtorFollowUp } from '../controller/debtorController.js';
import { authenticate, requireRole } from '../middleware/authenticate.js';

const router = express.Router();

router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
}, authenticate, requireRole('admin', 'manager'));

router.get('/', listDebtors);
router.get('/:id/follow-ups', listDebtorFollowUps);
router.post('/:id/follow-ups', recordDebtorFollowUp);
router.put('/:id/follow-ups/:followUpId', updateDebtorFollowUp);
router.delete('/:id/follow-ups/:followUpId', deleteDebtorFollowUp);

export default router;
