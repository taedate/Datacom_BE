import express from 'express';
import { createCreditor, deleteCreditor, listCreditors, markCreditorPaid } from '../controller/creditorController.js';
import { authenticate, requireRole } from '../middleware/authenticate.js';

const router = express.Router();

router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
}, authenticate, requireRole('admin', 'manager'));

router.get('/', listCreditors);
router.post('/', createCreditor);
router.put('/:id/paid', markCreditorPaid);
router.delete('/:id', deleteCreditor);

export default router;
