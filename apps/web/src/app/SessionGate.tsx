import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';
import {
  ChangePasswordPage,
  LockScreen,
  TwoStepPage,
  SignedInContext,
  signedOutOnPurpose,
  useSession,
} from '../features/auth/index.js';
import { rememberLanguage } from '../i18n/index.js';
import { errorMessage } from '../lib/errors.js';
import { AppLayout } from './AppLayout.js';
import { Button } from '../components/ui/index.js';
import { authCard, authScreen } from '../components/ui/styles.js';

/**
 * Everything but the sign-in page goes through here: no session → sign in (and come back); the second step of
 * the sign-in, if it is waiting (#170); a password set by
 * someone else → change it; idle → the lock screen. Only then the app. The server decides each of these; the
 * session is read again every 30 seconds and after any answer saying it changed.
 */
export function SessionGate() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const session = useSession();
  const language = session.data?.user.language;

  // The user's own language is taken when it is first known or changes (#173): not again on every render, which
  // would undo a switch made before it is saved, as at the second step of the sign-in.
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!language || applied.current === language) return;
    applied.current = language;
    if (i18n.language !== language) {
      void i18n.changeLanguage(language);
      rememberLanguage(language);
    }
  }, [language, i18n]);

  if (session.isPending)
    return (
      <p role="status" className="m-0 p-8 text-center text-body text-text-muted">
        {t('common.loading')}
      </p>
    );
  if (session.error && !session.data)
    return (
      <main id="content" className={authScreen}>
        <div role="alert" className={authCard}>
          <p className="m-0 text-body text-text">{errorMessage(t, session.error)}</p>
          <Button onClick={() => void session.refetch()}>{t('common.retry')}</Button>
        </div>
      </main>
    );
  if (!session.data) {
    const next = location.pathname + location.search;
    const back = next !== '/' && !signedOutOnPurpose();
    return <Navigate to={back ? `/login?next=${encodeURIComponent(next)}` : '/login'} replace />;
  }
  let screen = <AppLayout />;
  if (session.data.secondFactor) screen = <TwoStepPage />;
  else if (session.data.user.mustChangePassword) screen = <ChangePasswordPage />;
  else if (session.data.locked) screen = <LockScreen />;
  return <SignedInContext value={session.data}>{screen}</SignedInContext>;
}
