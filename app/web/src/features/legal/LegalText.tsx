import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cx, focusRing } from '../../ui/cx';
import { iconChevronDown } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { Spinner } from '../../ui/Spinner';
import { legalText, noticeText, type LegalPageName } from './documents';

const link = cx('[overflow-wrap:anywhere] text-primary underline', focusRing);
const INLINE =
  /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]*[^\s).,;:]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/;

/** Bold, links, and bare web and email addresses. */
function inline(text: string, newTab: boolean): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={i}>{inline(part.slice(2, -2), newTab)}</strong>;
    const [, words, address] = /^\[(.+)\]\((.+)\)$/.exec(part) ?? [];
    const href = address ?? (part.startsWith('http') ? part : `mailto:${part}`);
    return (
      <a
        key={i}
        href={href}
        className={link}
        {...(newTab && { target: '_blank', rel: 'noopener noreferrer' })}
      >
        {words ?? part}
      </a>
    );
  });
}

/** The Markdown our legal texts use (text/README.md); anything else shows as it was written. */
function blocks(text: string, newTab: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let items: string[] = [];
  const endList = () => {
    if (items.length === 0) return;
    out.push(
      <ul key={out.length} className="flex list-disc flex-col gap-2 pl-6">
        {items.map((item, i) => (
          <li key={i}>{inline(item, newTab)}</li>
        ))}
      </ul>,
    );
    items = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('- ')) {
      items.push(line.slice(2));
      continue;
    }
    endList();
    if (!line) continue;
    const key = out.length;
    if (line.startsWith('## '))
      out.push(
        <h2 key={key} className="ramp-card-title pt-4 text-primary">
          {inline(line.slice(3), newTab)}
        </h2>,
      );
    else if (line.startsWith('# '))
      out.push(
        <h1 key={key} className="ramp-page-title text-primary">
          {inline(line.slice(2), newTab)}
        </h1>,
      );
    else out.push(<p key={key}>{inline(line, newTab)}</p>);
  }
  endList();
  return out;
}

/** A legal text. With newTab its links leave this page as it is. */
function Text({
  text,
  newTab = false,
  className,
}: {
  text: string;
  newTab?: boolean;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col gap-3 text-primary-text', className)}>
      {blocks(text, newTab)}
    </div>
  );
}

/** The short privacy notice, for sign-up. Closed until asked for, but always in the page: the law
 * wants it given where the data is collected, not behind a link (LFPDPPP, article 16). */
export function LegalNotice({
  defaultOpen,
  className,
}: {
  defaultOpen?: boolean;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <details open={defaultOpen} className={cx('group', className)}>
      <summary
        className={cx(
          'flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 text-primary type-body-md [&::-webkit-details-marker]:hidden',
          focusRing,
        )}
      >
        {t('legal.viewNotice')}
        <Icon
          icon={iconChevronDown}
          size={20}
          className="shrink-0 transition-transform group-open:rotate-180"
        />
      </summary>
      <Text text={noticeText(i18n.language)} newTab className="pt-2 type-body-sm" />
    </details>
  );
}

/** One of the two long texts, in the app's language. */
export function LegalText({ name, className }: { name: LegalPageName; className?: string }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setFailed(false);
    legalText(name, i18n.language).then(
      (loaded) => current && setText(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [name, i18n.language]);
  if (failed) return <p role="alert">{t('legal.loadError')}</p>;
  if (text === null) return <Spinner size={32} />;
  return <Text text={text} className={className} />;
}
