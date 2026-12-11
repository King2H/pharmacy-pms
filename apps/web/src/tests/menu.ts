import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** A sidebar link, opening its section first if it is closed (sections start closed but for the current page's). */
export async function menuLink(user: UserEvent, section: string, page: string): Promise<HTMLElement> {
  const nav = await screen.findByRole('navigation', { name: 'Main menu' });
  const toggle = within(nav).getByRole('button', { name: section });
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
  return within(nav).getByRole('link', { name: page });
}
