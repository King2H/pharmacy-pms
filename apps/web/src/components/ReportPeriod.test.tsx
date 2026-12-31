import type { PnlPeriodChoice } from '@pms/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../i18n/index.js';
import { ReportPeriodFields, useReportPeriod } from './ReportPeriod.js';

let chosen: PnlPeriodChoice | undefined;

function Report({ initial }: { initial: PnlPeriodChoice }) {
  const period = useReportPeriod(initial);
  useEffect(() => {
    chosen = period.choice;
  }, [period.choice]);
  return <ReportPeriodFields period={period} branchCode="B01" scopes={false} />;
}

function renderReport(initial: PnlPeriodChoice) {
  render(
    <I18nextProvider i18n={createI18n('en')}>
      <Report initial={initial} />
    </I18nextProvider>,
  );
}

describe('report period', () => {
  it('takes a year typed over the one shown (clearing the field used to snap it back)', async () => {
    renderReport({ kind: 'month', calendar: 'gregorian', year: 2027, month: 12 });
    const user = userEvent.setup();
    const year = screen.getByLabelText('Year');
    await user.clear(year);
    await user.type(year, '2026');
    expect(year).toHaveValue(2026);
    expect(chosen).toEqual({ kind: 'month', calendar: 'gregorian', year: 2026, month: 12 });
  });

  it('keeps the last whole year while one is half typed, and shows it again on leaving the field', async () => {
    renderReport({ kind: 'fiscal_year', year: 2019 });
    const user = userEvent.setup();
    const year = screen.getByLabelText('Fiscal year (from Hamle 1)');
    await user.clear(year);
    await user.type(year, '20');
    expect(chosen).toEqual({ kind: 'fiscal_year', year: 2019 });
    await user.tab();
    expect(year).toHaveValue(2019);
  });
});
