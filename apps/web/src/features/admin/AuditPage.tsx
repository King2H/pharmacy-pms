import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useAuditEvents, useUsers } from './queries.js';

/** The audit trail, newest first, a page at a time. */
export function AuditPage() {
  const { t } = useTranslation();
  const events = useAuditEvents();
  const users = useUsers();
  const who = (id: string | null) => {
    if (!id) return t('common.none');
    return users.data?.find((u) => u.id === id)?.username ?? id.slice(0, 8);
  };
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('admin.auditTitle')}</h1>
      <QueryState query={events}>
        {(data) => (
          <>
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{t('admin.when')}</th>
                  <th scope="col">{t('admin.who')}</th>
                  <th scope="col">{t('admin.action')}</th>
                  <th scope="col">{t('admin.details')}</th>
                </tr>
              </thead>
              <tbody>
                {data.pages.flatMap((page) =>
                  page.events.map((event) => (
                    <tr key={event.seq}>
                      <td>{event.seq}</td>
                      <td>
                        <DateText value={event.occurredAt} dateTime />
                      </td>
                      <td>{who(event.userId)}</td>
                      <td>
                        <code>{event.action}</code>
                      </td>
                      <td className="wrap">
                        {[event.entityType, event.entityId].filter(Boolean).join(' ')}
                        {Object.keys(event.data).length > 0 && <code> {JSON.stringify(event.data)}</code>}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            {events.hasNextPage && (
              <button type="button" onClick={() => void events.fetchNextPage()} disabled={events.isFetchingNextPage}>
                {t('admin.older')}
              </button>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}
