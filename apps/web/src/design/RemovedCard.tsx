import type { ReactElement } from 'react';
import { cx } from './cx.ts';
import { displayName } from './person.ts';
import { PersonContent } from './PersonContent.tsx';
import './components.css';

export type RemovedKind = 'member' | 'position';

export type RemovedCardProps = {
  name: string;
  kind?: RemovedKind | undefined;
  callingTitle?: string | undefined;
  tags?: readonly string[] | undefined;
  needsApproval?: boolean | undefined;
  proposed?: boolean | undefined;
  release?: boolean | undefined;
  removedDate?: string | null | undefined;
  className?: string | undefined;
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

const removedDateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatRemovedStatus(removedDate: string | null | undefined): string {
  if (typeof removedDate !== 'string') return 'Removed from Current';
  const match = ISO_DATE.exec(removedDate);
  if (match === null) return 'Removed from Current';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return 'Removed from Current';
  }
  return `Removed ${removedDateFormat.format(date)}`;
}

export function RemovedCard({
  name,
  kind = 'member',
  callingTitle,
  tags,
  needsApproval,
  proposed,
  release,
  removedDate,
  className,
}: RemovedCardProps): ReactElement {
  const member = kind === 'member';
  return (
    <article aria-label={displayName(name)} className={cx('wb-removed', className)}>
      <PersonContent
        name={name}
        callingTitle={callingTitle}
        tags={tags}
        needsApproval={needsApproval}
        proposed={proposed}
        release={release}
        mutedAvatar={member}
        status={member ? formatRemovedStatus(removedDate) : 'Position removed from Current'}
      />
      <span
        className={cx('wb-removed-watermark', member ? undefined : 'wb-removed-watermark-position')}
        aria-hidden="true"
      >
        {member ? 'REMOVED' : 'POSITION REMOVED'}
      </span>
    </article>
  );
}
