import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Printer } from 'lucide-react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { Button, ButtonLink } from './index.js';

describe('Button', () => {
  it('is a plain button by default, so it never submits a form by accident', async () => {
    const submit = vi.fn((event: Event) => event.preventDefault());
    const click = vi.fn();
    render(
      <form onSubmit={(event) => submit(event.nativeEvent)}>
        <Button onClick={click}>Print</Button>
      </form>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(click).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits when asked to, and keyboard Enter and Space press it', async () => {
    const submit = vi.fn((event: Event) => event.preventDefault());
    render(
      <form onSubmit={(event) => submit(event.nativeEvent)}>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>,
    );
    screen.getByRole('button', { name: 'Save' }).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('is named by its text alone: the icon is hidden from screen readers', () => {
    render(<Button icon={Printer}>Print</Button>);
    const button = screen.getByRole('button', { name: 'Print' });
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('does nothing when disabled', async () => {
    const click = vi.fn();
    render(
      <Button disabled onClick={click}>
        Void
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Void' }));
    expect(click).not.toHaveBeenCalled();
  });

  it('reports a pressed state for toggles', () => {
    render(<Button aria-pressed="true">Amharic</Button>);
    expect(screen.getByRole('button', { name: 'Amharic', pressed: true })).toBeInTheDocument();
  });

  it('uses only the classes of its variant: each variant is a fixed, complete class list', () => {
    render(
      <>
        <Button variant="primary">A</Button>
        <Button variant="danger">B</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'A' }).className).toContain('bg-primary');
    expect(screen.getByRole('button', { name: 'A' }).className).not.toContain('bg-danger');
    expect(screen.getByRole('button', { name: 'B' }).className).toContain('bg-danger');
  });
});

describe('ButtonLink', () => {
  it('is a link to the page, styled as a button', () => {
    render(
      <MemoryRouter>
        <ButtonLink to="/reports/sales">Sales report</ButtonLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Sales report' })).toHaveAttribute('href', '/reports/sales');
  });
});
