import type {
  CreateReferenceEntryRequest,
  ReferenceEntry,
  ReferenceKind,
  UpdateReferenceEntryRequest,
} from '@pms/shared';
import { api } from '../../lib/api.js';

export const catalogueApi = {
  referenceEntries: (kind: ReferenceKind, signal?: AbortSignal) =>
    api.get<ReferenceEntry[]>(`/reference/${kind}`, { signal }),
  createReferenceEntry: (kind: ReferenceKind, body: CreateReferenceEntryRequest) =>
    api.post<ReferenceEntry>(`/reference/${kind}`, body),
  updateReferenceEntry: (kind: ReferenceKind, id: string, body: UpdateReferenceEntryRequest) =>
    api.patch<ReferenceEntry>(`/reference/${kind}/${id}`, body),
};
