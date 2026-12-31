import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeApi, ok, on, session } from '../tests/fakeApi.js';
import { renderApp } from '../tests/renderApp.js';

// jsdom has no modal dialogs: these stand in for the browser's open and close. Escape and the inert page are the
// browser's own.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

describe('switch user', () => {
  it('opens a modal named by its title with the PIN form, and Cancel hands focus back to the button', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({}))));
    renderApp('/account');
    const user = userEvent.setup();
    const opener = await screen.findByRole('button', { name: 'Switch user' });
    await user.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Switch user' });
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).getByText('Hand this terminal to another user of this branch with their PIN.')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Switch' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('is unavailable to a user without a PIN', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ user: { hasPin: false } }))));
    renderApp('/account');
    expect(await screen.findByRole('button', { name: 'Switch user' })).toBeDisabled();
  });
});
