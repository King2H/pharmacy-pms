import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useSignedIn } from '../auth/index.js';
import { Button, Input, PageHeader } from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';

const MAX_SLIPS = 20;
const LINES = 8;

/** A line to write on. */
const blank = 'inline-block min-h-[1.2rem] min-w-40 border-0 border-b border-solid border-current';
const shortBlank = 'inline-block min-h-[1.2rem] min-w-20 border-0 border-b border-solid border-current';
const slipCell = 'border-0 border-b border-solid border-border px-[0.6rem] py-[0.45rem] text-left align-top';
const slipLine = `${slipCell} h-[1.6rem]`;

/** The slip numbers to print: from the first one typed (its digits counted up, its prefix kept), or blank. */
export function slipNumbers(first: string, count: number): (string | null)[] {
  const match = /^(.*?)(\d+)$/.exec(first.trim());
  if (!match) return Array.from({ length: count }, () => null);
  const [, prefix = '', digits = ''] = match;
  const start = Number(digits);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(digits.length, '0')}`);
}

/**
 * `/paper-slips` (#164, CA-18): blank paper sale slips, printed ahead and kept at each counter for when the server is
 * down. Each records what late entry needs: the slip number, the date and time, each line, the payment and who sold
 * it, and leaves room for who entered it afterwards and as which sale. Numbered from a first number, or left blank to
 * be numbered by hand.
 */
export function PaperSlipsPage() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const [count, setCount] = useState('4');
  const [first, setFirst] = useState('');
  const howMany = Math.min(MAX_SLIPS, Math.max(1, Math.trunc(Number(count)) || 1));
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;
  const numbers = slipNumbers(first, howMany);

  return (
    <section aria-labelledby="page-title">
      <div className="mx-auto w-full max-w-content print:hidden">
        <PageHeader title={<span id="page-title">{t('paperSlip.title')}</span>} description={t('paperSlip.explain')} />
        <div className="mb-6 flex flex-wrap items-end gap-4">
          <div className={`${fieldStack} w-40`}>
            <label htmlFor="slip-count" className={fieldLabel}>
              {t('paperSlip.count')}
            </label>
            <Input
              id="slip-count"
              inputMode="numeric"
              value={count}
              onChange={(event) => setCount(event.target.value)}
              aria-describedby="slip-count-hint"
            />
            <span id="slip-count-hint" className={fieldHint}>
              {t('paperSlip.countHint', { max: MAX_SLIPS })}
            </span>
          </div>
          <div className={`${fieldStack} w-48`}>
            <label htmlFor="slip-first" className={fieldLabel}>
              {t('paperSlip.first')}
            </label>
            <Input
              id="slip-first"
              value={first}
              maxLength={30}
              placeholder="P-0001"
              onChange={(event) => setFirst(event.target.value)}
            />
          </div>
          <Button onClick={() => window.print()}>{t('paperSlip.print')}</Button>
          <Link to="/late-entries" className={`${textLink} self-center`}>
            {t('paperSlip.toLateEntry')}
          </Link>
        </div>
      </div>
      <div className="grid gap-4">
        {numbers.map((number, index) => (
          <article
            key={index}
            className="max-w-[40rem] border border-solid border-border px-4 py-3 print:break-inside-avoid print:border-[#000]"
            aria-label={t('paperSlip.sheet', { n: index + 1 })}
          >
            <header>
              <strong>{branch}</strong>
              <h2 className="my-1 text-[1.1rem]">{t('paperSlip.heading')}</h2>
              <p>
                {t('paperSlip.number')}: <span className={blank}>{number ?? ''}</span>
              </p>
            </header>
            <p>
              {t('paperSlip.date')}: <span className={blank} /> {t('paperSlip.time')}: <span className={shortBlank} />
            </p>
            <table className="w-full border-collapse bg-surface">
              <thead>
                <tr>
                  <th scope="col" className={slipCell}>
                    {t('paperSlip.product')}
                  </th>
                  <th scope="col" className={slipCell}>
                    {t('paperSlip.unit')}
                  </th>
                  <th scope="col" className={slipCell}>
                    {t('paperSlip.quantity')}
                  </th>
                  <th scope="col" className={slipCell}>
                    {t('paperSlip.price')}
                  </th>
                  <th scope="col" className={slipCell}>
                    {t('paperSlip.amount')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: LINES }, (_, line) => (
                  <tr key={line}>
                    <td className={slipLine} />
                    <td className={slipLine} />
                    <td className={slipLine} />
                    <td className={slipLine} />
                    <td className={slipLine} />
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-[0.4rem] [&_dd]:m-0">
              <dt>{t('paperSlip.discount')}</dt>
              <dd className={blank} />
              <dt>{t('paperSlip.total')}</dt>
              <dd className={blank} />
              <dt>{t('paperSlip.payment')}</dt>
              <dd>{t('paperSlip.paymentHint')}</dd>
              <dt>{t('paperSlip.reference')}</dt>
              <dd className={blank} />
              <dt>{t('paperSlip.customer')}</dt>
              <dd className={blank} />
              <dt>{t('paperSlip.soldBy')}</dt>
              <dd className={blank} />
            </dl>
            <p className="slip-note">{t('paperSlip.noPrescription')}</p>
            <footer>
              {t('paperSlip.enteredAs')}: <span className={blank} /> {t('paperSlip.enteredBy')}:{' '}
              <span className={blank} />
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}
