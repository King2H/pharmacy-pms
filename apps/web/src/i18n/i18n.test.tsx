import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fail, fakeApi, ok, on, session } from '../tests/fakeApi.js';
import { renderApp } from '../tests/renderApp.js';
import { am } from './am.js';
import { en } from './en.js';
import { initialLanguage } from './index.js';

function keys(messages: object, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keys(value as object, `${prefix}${key}.`),
  );
}

function placeholders(messages: object): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  const walk = (node: object, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') found[prefix + key] = (value.match(/\{\{\w+\}\}/g) ?? []).sort();
      else walk(value as object, `${prefix}${key}.`);
    }
  };
  walk(messages, '');
  return found;
}

describe('Translations', () => {
  it('has every text in both languages, with the same placeholders', () => {
    expect(keys(am).sort()).toEqual(keys(en).sort());
    expect(placeholders(am)).toEqual(placeholders(en));
  });

  it('starts in Amharic on a computer where no language was chosen', () => {
    expect(initialLanguage()).toBe('am');
  });
});

describe('Language switch', () => {
  it('switches before sign-in and remembers the choice on this computer', async () => {
    fakeApi(on('GET', '/auth/session', fail(401, 'UNAUTHENTICATED')));
    renderApp('/login', 'am');
    await screen.findByRole('heading', { name: am.auth.signInTitle });
    expect(document.documentElement.lang).toBe('am');

    await userEvent.setup().click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: en.auth.signInTitle })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.lang).toBe('en');
    expect(initialLanguage()).toBe('en');
  });

  it("saves a signed-in user's choice as their own preference", async () => {
    let language: 'am' | 'en' = 'en';
    const calls = fakeApi(
      on('GET', '/auth/session', () => ok(session({ user: { language } }))),
      on('PUT', '/auth/preferences', (call) => {
        language = (call.body as { language: 'am' | 'en' }).language;
        return ok(session({ user: { language } }));
      }),
    );
    renderApp('/', 'en');
    await screen.findByRole('heading', { name: 'Home' });

    await userEvent.setup().click(screen.getByRole('button', { name: 'አማርኛ' }));
    expect(await screen.findByRole('heading', { name: am.home.title })).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ language: 'am' });
  });

  it("follows the signed-in user's language, whatever this computer last used", async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ user: { language: 'am' } }))));
    renderApp('/', 'en');
    expect(await screen.findByRole('heading', { name: am.home.title })).toBeInTheDocument();
    await waitFor(() => expect(initialLanguage()).toBe('am'));
  });
});
