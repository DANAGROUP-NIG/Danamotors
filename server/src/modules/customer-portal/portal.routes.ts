import { NotificationService } from '../notification/notification.service';
import { listNotificationsQuerySchema, notificationIdParamSchema } from '../notification/notification.validation';
import { z } from 'zod';
import { WorkshopMasterService } from '../workshop/workshop-master.service';
import { Router } from 'express';
import { PortalController } from './portal.controller';
import { validateRequest } from '../../middleware/requestValidator';
import { customerAuthMiddleware } from '../../middleware/customerAuthMiddleware';
import {
  idParamSchema,
  updateProfileSchema,
  changePasswordSchema,
  estimateApprovalSchema,
  jobCardListQuerySchema,
  createPortalVehicleSchema,
  createPortalAppointmentSchema,
  creditDecisionSchema,
} from './portal.validation';

const router = Router();
const controller = new PortalController();

router.use(customerAuthMiddleware);
router.get('/notifications', validateRequest(listNotificationsQuerySchema), async (req, res, next) => {
  try { res.json({ status: 'success', data: await new NotificationService().listCustomer(req.customer!.customerId, Number(req.query.page) || 1, Number(req.query.limit) || 20) }); } catch (error) { next(error); }
});
router.patch('/notifications/:id/read', validateRequest(notificationIdParamSchema), async (req, res, next) => {
  try { await new NotificationService().markCustomerRead(req.params.id, req.customer!.customerId); res.json({ status: 'success', data: null }); } catch (error) { next(error); }
});
router.get('/catalogue', validateRequest(z.object({ query: z.object({ kind: z.enum(['MAKE', 'PRODUCT', 'MODEL', 'VARIANT', 'COLOUR']), search: z.string().optional() }) })), async (req, res, next) => {
  try { res.json({ status: 'success', data: await new WorkshopMasterService().list({ kind: req.query.kind as 'VARIANT', search: req.query.search as string | undefined, page: 1, limit: 50 }) }); } catch (error) { next(error); }
});

/**
 * @openapi
 * /portal/me:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: Get customer profile
 *     description: Returns the authenticated customer's own profile.
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Customer profile
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/StandardResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       $ref: '#/components/schemas/CustomerDTO'
 *   put:
 *     tags:
 *       - Customer Portal
 *     summary: Update customer profile
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               firstName: { type: string }
 *               lastName: { type: string }
 *               phoneNumber: { type: string }
 *               address: { type: string }
 *     responses:
 *       200:
 *         description: Profile updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/me/password:
 *   put:
 *     tags:
 *       - Customer Portal
 *     summary: Change customer password
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [currentPassword, newPassword]
 *             properties:
 *               currentPassword: { type: string }
 *               newPassword: { type: string, minLength: 6 }
 *     responses:
 *       200:
 *         description: Password changed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/dashboard:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: Customer dashboard summary
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Customer dashboard data
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/vehicles:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: List customer's vehicles
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Customer vehicles
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   post:
 *     tags:
 *       - Customer Portal
 *     summary: Register a new vehicle
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [vin, make, model, year]
 *             properties:
 *               registrationNumber: { type: string }
 *               make: { type: string }
 *               model: { type: string }
 *               year: { type: integer }
 *               color: { type: string }
 *               vin: { type: string }
 *     responses:
 *       201:
 *         description: Vehicle registered
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/job-cards:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: List customer's job cards
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Customer job cards
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/appointments:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: List customer's appointments
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Customer appointments
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *   post:
 *     tags:
 *       - Customer Portal
 *     summary: Book a service appointment
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [vehicleId, scheduledDate]
 *             properties:
 *               vehicleId: { type: string }
 *               scheduledDate: { type: string, format: date-time }
 *               serviceType: { type: string }
 *               notes: { type: string }
 *     responses:
 *       201:
 *         description: Appointment booked
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/invoices:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: List customer's invoices
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Customer invoices
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/estimates/{id}/approval:
 *   post:
 *     tags:
 *       - Customer Portal
 *     summary: Approve or reject a repair estimate
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *         description: Estimate ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [approved]
 *             properties:
 *               approved: { type: boolean }
 *               comments: { type: string }
 *     responses:
 *       200:
 *         description: Estimate decision submitted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/credit:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: Get customer's credit account
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Credit account details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *
 * /portal/credit/advance-requests:
 *   get:
 *     tags:
 *       - Customer Portal
 *     summary: List customer's advance requests
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Advance requests list
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 */
router.get('/me', controller.getMe);
router.put('/me', validateRequest(updateProfileSchema), controller.updateProfile);
router.put('/me/password', validateRequest(changePasswordSchema), controller.changePassword);

router.get('/dashboard', controller.getDashboard);

router.get('/vehicles', controller.getVehicles);
router.post('/vehicles', validateRequest(createPortalVehicleSchema), controller.registerVehicle);
router.get('/vehicles/:id', validateRequest(idParamSchema), controller.getVehicle);

router.get('/job-cards', validateRequest(jobCardListQuerySchema), controller.getJobCards);
router.get('/job-cards/:id', validateRequest(idParamSchema), controller.getJobCard);

router.get('/appointments', controller.getAppointments);
router.post('/appointments', validateRequest(createPortalAppointmentSchema), controller.bookAppointment);

router.get('/services', controller.getServices);

router.get('/invoices', controller.getInvoices);
router.get('/invoices/:id', validateRequest(idParamSchema), controller.getInvoice);

router.post('/estimates/:id/approval', validateRequest(estimateApprovalSchema), controller.submitEstimateApproval);

router.get('/credit', controller.getCredit);
router.get(['/credit/advance-requests', '/credit/applications'], controller.getCreditApplications);
/**
 * @openapi
 * /portal/credit/advance-requests/{id}/decision:
 *   post:
 *     tags: [Customer Portal]
 *     summary: Approve or decline a pending customer advance request
 *     description: Approval atomically consumes the oldest available receipt advances and note credits through dated ReceiptAllocation rows, reduces invoice outstandingAmount, and sets Paid or Partially Paid from the remaining balance. Only the authenticated customer's pending application can be decided. An application can be decided once.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [approved]
 *             properties:
 *               approved: { type: boolean }
 *               comments: { type: string }
 *           example: { approved: true, comments: Apply my credit to this invoice }
 *     responses:
 *       200:
 *         description: Decision saved; invoice status reflects the updated outstanding balance
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardResponse'
 *       400:
 *         description: Invalid input or cancelled invoice
 *       404:
 *         description: Application not found for this customer
 *       409:
 *         description: Already decided, insufficient customer credit, or amount exceeds current invoice outstanding
 */
router.post(['/credit/advance-requests/:id/decision', '/credit/applications/:id/decision'], validateRequest(creditDecisionSchema), controller.decideCreditApplication);

export default router;

