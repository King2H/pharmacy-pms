import type { SessionResponse } from '@pms/shared';
import { createContext, useContext } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { setCsrfToken } from '../../lib/api.js';
import { authApi, fetchSession } from './api.js';

export const sessionKey = ['session'] as const;

/** How often the session is read again, to show the idle lock the server decided on. Not counted as activity. */
export const SESSION_POLL_MS = 30_000;

export function storeSession(client: QueryClient, session: SessionResponse | null): void {
  setCsrfToken(session?.csrfToken ?? null);
  client.setQueryData(sessionKey, session);
}

export function useSession() {
  return useQuery({
    queryKey: sessionKey,
    queryFn: async () => {
      const session = await fetchSession();
      setCsrfToken(session?.csrfToken ?? null);
      return session;
    },
    refetchInterval: SESSION_POLL_MS,
    refetchIntervalInBackground: true,
    staleTime: SESSION_POLL_MS,
    retry: false,
  });
}

/**
 * The session the gate let through, for the screens behind it. Taken from the gate's render, not the cache: a
 * screen re-rendering on its own (its sign-out button, say) must not see the session vanish before the gate
 * has moved it away.
 */
export const SignedInContext = createContext<SessionResponse | null>(null);

export function useSignedIn(): SessionResponse {
  const session = useContext(SignedInContext);
  if (!session) throw new Error('useSignedIn() outside the signed-in part of the app');
  return session;
}

let signedOut = false;

/**
 * Whether the screen is signed out because its user signed out (not because the session ended): then the
 * next person starts at the home page, not at the page the previous user had open.
 */
export function signedOutOnPurpose(): boolean {
  return signedOut;
}

/** Each of these answers a new session (or none), which replaces the cached one; everything else is refetched. */
function useSessionMutation<V>(fn: (variables: V) => Promise<SessionResponse | void>, signsOut = false) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (session) => {
      const next = session ?? null;
      signedOut = signsOut;
      // The session first, so the gate leaves the signed-in screens before their data goes.
      storeSession(client, next);
      const others = { predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== sessionKey[0] };
      if (next === null) client.removeQueries(others);
      else void client.invalidateQueries(others);
    },
  });
}

export const useLogin = () => useSessionMutation(authApi.login);
export const useSwitchUser = () => useSessionMutation(authApi.switchUser);
export const useLogout = () => useSessionMutation(authApi.logout, true);
export const useChangePassword = () => useSessionMutation(authApi.changePassword);
export const useSetPreferences = () => useSessionMutation(authApi.setPreferences);
export const useVerifyTwoStep = () => useSessionMutation(authApi.verifyTwoStep);
export const useTurnOffTwoStep = () => useSessionMutation(authApi.turnOffTwoStep);
/** A new secret, or a new set of recovery codes: neither changes the session until a code confirms the secret. */
export const useSetUpTwoStep = () => useMutation({ mutationFn: authApi.setUpTwoStep });
export const useConfirmTwoStep = () => useMutation({ mutationFn: authApi.confirmTwoStep });
export const useRenewRecoveryCodes = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: authApi.renewRecoveryCodes,
    onSuccess: () => void client.invalidateQueries({ queryKey: sessionKey }),
  });
};
