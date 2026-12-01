import type { Appointment, BookingExtra, BookingRequest } from '@/features/appointments/types/appointment.types';
import type { CreateJobCardPayload } from '@/features/job-cards/api/job-card.api';
/** Preserve detailed stored rows rather than flattening away codes or amounts. */
export function bookingExtras(appointment: Appointment): BookingExtra {
  const rows: BookingRequest[] = (appointment.requests ?? []).map(row => ({ description: row.description, complaintCodeId: row.complaintCodeId ?? '', defectCode: row.defectCode ?? undefined, spare: Number(row.estimatedParts), oil: Number(row.estimatedOil), labour: Number(row.estimatedLabour) }));
  const detailed = rows.length > 1 || rows.some(row => row.complaintCodeId || row.defectCode || row.spare || row.oil || row.labour);
  return { mileage: appointment.mileage ?? undefined, acFitted: appointment.acFitted ?? false, followUpJobId: appointment.followUpJobId, requests: detailed ? rows : rows[0]?.description ?? '' };
}

export function bookingRequestPayload(requests: BookingExtra['requests']) {
  if (typeof requests === 'string') return requests.trim();
  return requests?.map(row => ({ description: row.description.trim(), complaintCodeId: row.complaintCodeId || undefined, defectCode: row.defectCode?.trim() || undefined, spare: row.spare, oil: row.oil, labour: row.labour }));
}

export function bookingRequestsEqual(left: BookingExtra['requests'], right: BookingExtra['requests']) {
  const comparable = (value: BookingExtra['requests']) => {
    const payload = bookingRequestPayload(value);
    return typeof payload === 'string' ? [{ description: payload, spare: 0, oil: 0, labour: 0 }] : payload;
  };
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

export function bookingRequestsValid(requests: BookingExtra['requests']) {
  if (typeof requests === 'string') return !!requests.trim();
  return !!requests?.length && requests.length <= 100 && requests.every(row => !!row.description.trim() || !!row.complaintCodeId || !!row.defectCode);
}

/** What the advisor records when the booked vehicle arrives. Everything else comes from the booking. */
export type BookingArrival = {
  mileage: number;
  serviceAdvisorId: string;
  odometerReplaced?: boolean;
  odometerReplacedReason?: string;
  warrantyAcknowledged: boolean;
  acknowledgedCampaignIds: string[];
  /** Only when the booking has no workshop service type. */
  serviceTypeId?: string;
  /** Only when the booking has no customer request. */
  request?: string;
};

/**
 * Checking a booked vehicle in opens its job card from the booking. The promised delivery and the
 * customer's signature are taken in the job card's check-in Details and Consent steps.
 */
export function bookingCheckInPayload(appointment: Appointment, arrival: BookingArrival): CreateJobCardPayload {
  const complaints = (appointment.requests ?? []).map(row => ({ description: row.description, defectCode: row.defectCode ?? undefined, complaintCodeId: row.complaintCodeId ?? undefined, spare: Number(row.estimatedParts), oil: Number(row.estimatedOil), labour: Number(row.estimatedLabour) }));
  const request = arrival.request?.trim() ?? '';
  const replaced = !!arrival.odometerReplaced;
  return {
    appointmentId: appointment.id,
    customerId: appointment.customerId,
    vehicleId: appointment.vehicleId,
    branchName: appointment.branch?.name ?? '',
    serviceId: appointment.serviceId ?? undefined,
    serviceTypeId: appointment.serviceTypeId || arrival.serviceTypeId || '',
    serviceAdvisorId: arrival.serviceAdvisorId,
    mileage: arrival.mileage,
    odometerReplaced: replaced || undefined,
    odometerReplacedReason: replaced ? arrival.odometerReplacedReason?.trim() : undefined,
    warrantyAcknowledged: arrival.warrantyAcknowledged,
    acknowledgedCampaignIds: arrival.acknowledgedCampaignIds,
    complaints: complaints.length ? complaints : [{ description: request }],
    description: (complaints.length ? complaints.map(row => row.description).join('; ') : request).slice(0, 5000),
  };
}

/** Booking facts the check-in cannot go ahead without, in the order the advisor fixes them. */
export function bookingCheckInGaps(appointment: Appointment, arrival: Partial<BookingArrival>): string[] {
  const gaps: string[] = [];
  if (!appointment.serviceTypeId && !arrival.serviceTypeId) gaps.push('Choose the workshop service type');
  if (!appointment.requests?.length && !arrival.request?.trim()) gaps.push('Enter the customer request');
  if (!arrival.serviceAdvisorId) gaps.push('Choose the service advisor receiving the vehicle');
  if (arrival.mileage === undefined) gaps.push('Enter the current mileage');
  if (arrival.odometerReplaced && !arrival.odometerReplacedReason?.trim()) gaps.push('Enter the reason for the odometer replacement');
  return gaps;
}
