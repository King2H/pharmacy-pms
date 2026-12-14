import type {
  CreateFacilityRequest,
  CreatePrescriberRequest,
  Facility,
  FacilityListResponse,
  FacilityQuery,
  Prescriber,
  PrescriberListResponse,
  PrescriberQuery,
  UpdateFacilityRequest,
  UpdatePrescriberRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export type NewFacility = Partial<CreateFacilityRequest> & Pick<CreateFacilityRequest, 'name' | 'kind'>;
export type NewPrescriber = Partial<CreatePrescriberRequest> & Pick<CreatePrescriberRequest, 'fullName' | 'profession'>;

export const facilitiesApi = {
  list: (query: Partial<FacilityQuery>, signal?: AbortSignal) =>
    api.get<FacilityListResponse>('/facilities', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Facility>(`/facilities/${id}`, { signal }),
  create: (body: NewFacility) => api.post<Facility>('/facilities', body),
  update: (id: string, body: UpdateFacilityRequest) => api.patch<Facility>(`/facilities/${id}`, body),
};

export const prescribersApi = {
  list: (query: Partial<PrescriberQuery>, signal?: AbortSignal) =>
    api.get<PrescriberListResponse>('/prescribers', { query, signal }),
  one: (id: string, signal?: AbortSignal) => api.get<Prescriber>(`/prescribers/${id}`, { signal }),
  create: (body: NewPrescriber) => api.post<Prescriber>('/prescribers', body),
  update: (id: string, body: UpdatePrescriberRequest) => api.patch<Prescriber>(`/prescribers/${id}`, body),
};
