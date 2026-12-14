import type {
  Attachment,
  CancelPrescriptionRequest,
  Prescription,
  PrescriptionListResponse,
  PrescriptionQuery,
  PrescriptionRequestInput,
} from '@pms/shared';
import { api, apiUrl } from '../../lib/api.js';

export const prescriptionsApi = {
  list: (query: Partial<PrescriptionQuery>, signal?: AbortSignal) =>
    api.get<PrescriptionListResponse>('/prescriptions', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Prescription>(`/prescriptions/${id}`, { signal }),
  create: (body: PrescriptionRequestInput) => api.post<Prescription>('/prescriptions', body),
  update: (id: string, body: PrescriptionRequestInput) => api.put<Prescription>(`/prescriptions/${id}`, body),
  cancel: (id: string, body: CancelPrescriptionRequest) => api.post<Prescription>(`/prescriptions/${id}/cancel`, body),
  attach: (id: string, file: File) =>
    api.upload<Attachment>(`/prescriptions/${id}/attachments`, file, { fileName: file.name }),
  /** Where the browser loads an attachment itself (an image, or a PDF in a new tab). */
  fileUrl: (id: string, attachmentId: string) => apiUrl(`/prescriptions/${id}/attachments/${attachmentId}`),
};
