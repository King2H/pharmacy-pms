import type {
  ChangePasswordRequest,
  LoginRequest,
  PreferencesRequest,
  SessionResponse,
  SwitchUserRequest,
} from '@pms/shared';
import { api, ApiError } from '../../lib/api.js';

/** The signed-in session, or null when there is none (never signed in, signed out, or timed out). */
export async function fetchSession(): Promise<SessionResponse | null> {
  try {
    return await api.get<SessionResponse>('/auth/session');
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'UNAUTHENTICATED' || error.code === 'SESSION_EXPIRED')) {
      return null;
    }
    throw error;
  }
}

export const authApi = {
  login: (body: LoginRequest) => api.post<SessionResponse>('/auth/login', body),
  switchUser: (body: SwitchUserRequest) => api.post<SessionResponse>('/auth/switch', body),
  logout: () => api.post<void>('/auth/logout'),
  changePassword: (body: ChangePasswordRequest) => api.post<SessionResponse>('/auth/password', body),
  setPreferences: (body: PreferencesRequest) => api.put<SessionResponse>('/auth/preferences', body),
};
