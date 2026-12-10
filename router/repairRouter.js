import express from "express";
import * as repairController from '../controller/repairController.js';
import { auditEvent } from '../middleware/auditTrail.js';
import { authenticate, optionalAuthenticate } from '../middleware/authenticate.js';

const router = express.Router();

router.use(optionalAuthenticate);

router.get('/get-case-info', repairController.getCaseInfo);
router.get('/get-filter-options', repairController.getFilterOptions);
router.post('/repair-warranty/check', authenticate, repairController.checkRepairWarranty);
router.post('/repair-warranty/prefill', authenticate, repairController.getWarrantyRepairDraft);

router.get('/get-case-detail/:id', repairController.getCaseDetail); // สำหรับดึงข้อมูลแก้ไข
router.post('/create-case', auditEvent({
	module: 'repair',
	entityType: 'caseRepair',
	successAction: 'CASE_CREATED',
	failAction: 'CASE_CREATED',
	usesTransactionSnapshots: true,
	failSeverity: 'warning',
	entityIdResolver: ({ responseBody }) => responseBody?.caseId || null,
	detailBuilder: ({ req, responseBody, success }) => ({
		caseId: responseBody?.caseId || null,
		caseType: req.body?.caseType || null,
		caseStatus: req.body?.caseStatus || null,
		warrantySourceCaseId: success ? responseBody?.data?.warrantySourceCaseId || null : null,
	}),
}), repairController.createCase);           // สำหรับสร้างใหม่
router.post('/update-case', auditEvent({
	module: 'repair',
	entityType: 'caseRepair',
	successAction: 'CASE_UPDATED',
	failAction: 'CASE_UPDATED',
	usesTransactionSnapshots: true,
	failSeverity: 'warning',
	entityIdResolver: ({ req }) => req.body?.caseId || null,
	detailBuilder: ({ req }) => ({
		caseId: req.body?.caseId || null,
		newStatus: req.body?.caseStatus || null,
	}),
}), repairController.updateCase);
router.post('/update-case-status', auditEvent({
	module: 'repair',
	entityType: 'caseRepair',
	successAction: 'CASE_STATUS_UPDATED',
	failAction: 'CASE_STATUS_UPDATED',
	failSeverity: 'warning',
	entityIdResolver: ({ req }) => req.body?.caseId || null,
	detailBuilder: ({ req }) => ({
		caseId: req.body?.caseId || null,
		newStatus: req.body?.caseStatus || null,
	}),
}), repairController.updateCaseStatus);

router.post('/prepare-case-print', auditEvent({
	module: 'repair', entityType: 'caseRepair', successAction: 'CASE_PRINT_PREPARED', failSeverity: 'warning',
	entityIdResolver: ({ req }) => req.body?.caseId || null,
}), repairController.prepareCasePrint);

router.post('/delete-case', auditEvent({
	module: 'repair',
	entityType: 'caseRepair',
	successAction: 'CASE_DELETED',
	failAction: 'CASE_DELETED',
	failSeverity: 'warning',
	entityIdResolver: ({ req }) => req.body?.caseId || null,
}), repairController.deleteCase);
router.get('/tracking-status', repairController.getTrackingByPhone);

export default router;
