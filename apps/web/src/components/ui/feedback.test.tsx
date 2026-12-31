import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../../i18n/index.js';
import { Badge, EmptyState, Loading, Notice } from './index.js';

describe('feedback', () => {
  it('reads a critical notice out at once, and the others when the reader is free', () => {
    render(
      <>
        <Notice tone="critical" title="Backup failed">
          The last backup could not be written.
        </Notice>
        <Notice tone="warning" title="Backup overdue" action={<a href="/system">Open system status</a>} />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Backup failed');
    expect(screen.getByRole('alert')).toHaveTextContent('The last backup could not be written.');
    expect(screen.getByRole('status')).toHaveTextContent('Backup overdue');
    expect(screen.getByRole('link', { name: 'Open system status' })).toBeInTheDocument();
    for (const icon of document.querySelectorAll('svg')) expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps a standing note quiet: it is part of the page, not news', () => {
    render(<Notice standing>A management report, not a statutory statement.</Notice>);
    expect(screen.getByRole('note')).toHaveTextContent('A management report');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says a badge in words, whatever its colour', () => {
    render(<Badge tone="danger">Recalled</Badge>);
    expect(screen.getByText('Recalled')).toBeInTheDocument();
  });

  it('tells the reader there is nothing, and what to try', () => {
    render(<EmptyState message="No sales in this period" hint="Choose another month or branch" />);
    expect(screen.getByText('No sales in this period')).toBeInTheDocument();
    expect(screen.getByText('Choose another month or branch')).toBeInTheDocument();
  });

  it('announces loading in the reader’s language', async () => {
    const i18n = await createI18n('am');
    render(
      <I18nextProvider i18n={i18n}>
        <Loading />
      </I18nextProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('common.loading'));
    expect(screen.getByRole('status')).not.toHaveTextContent('Loading…');
  });
});
