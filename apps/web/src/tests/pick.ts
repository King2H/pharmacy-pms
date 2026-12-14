import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Picks a record in a search picker (#96): types part of it, then clicks the result offered. */
export async function pick(user: UserEvent, label: string, typed: string, option: string | RegExp): Promise<void> {
  const box = await screen.findByRole('combobox', { name: label });
  await user.clear(box);
  await user.type(box, typed);
  const results = await screen.findByRole('listbox', { name: label });
  await user.click(await within(results).findByRole('option', { name: option }));
}
