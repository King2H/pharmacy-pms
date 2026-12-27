import type {
  ChangePasswordRequest,
  ConfirmTwoStepRequest,
  RecoveryCodes,
  RenewRecoveryCodesRequest,
  SetUpTwoStepRequest,
  TurnOffTwoStepRequest,
  TwoStepSetup,
  VerifyTwoStepRequest,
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
  verifyTwoStep: (body: VerifyTwoStepRequest) => api.post<SessionResponse>('/auth/two-step/verify', body),
  setUpTwoStep: (body: SetUpTwoStepRequest) => api.post<TwoStepSetup>('/auth/two-step/setup', body),
  confirmTwoStep: (body: ConfirmTwoStepRequest) =>
    api.post<RecoveryCodes & { session: SessionResponse }>('/auth/two-step/confirm', body),
  turnOffTwoStep: (body: TurnOffTwoStepRequest) => api.post<SessionResponse>('/auth/two-step/off', body),
  renewRecoveryCodes: (body: RenewRecoveryCodesRequest) =>
    api.post<RecoveryCodes>('/auth/two-step/recovery-codes', body),
};
