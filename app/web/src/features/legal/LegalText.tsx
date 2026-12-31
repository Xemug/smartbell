import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cx, focusRing } from '../../ui/cx';
import { Spinner } from '../../ui/Spinner';
import { legalText, type LegalDocument } from './documents';

const link = cx('[overflow-wrap:anywhere] text-primary underline', focusRing);
const INLINE =
  /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]*[^\s).,;:]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/;

/** Bold, links, and bare web and email addresses. */
function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
    const [, words, address] = /^\[(.+)\]\((.+)\)$/.exec(part) ?? [];
    const href = address ?? (part.startsWith('http') ? part : `mailto:${part}`);
    return (
      <a key={i} href={href} className={link}>
        {words ?? part}
      </a>
    );
  });
}

/** The Markdown our legal texts use (text/README.md); anything else shows as it was written. */
function blocks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let items: string[] = [];
  const endList = () => {
    if (items.length === 0) return;
    out.push(
      <ul key={out.length} className="flex list-disc flex-col gap-2 pl-6">
        {items.map((item, i) => (
          <li key={i}>{inline(item)}</li>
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
          {inline(line.slice(3))}
        </h2>,
      );
    else if (line.startsWith('# '))
      out.push(
        <h1 key={key} className="ramp-page-title text-primary">
          {inline(line.slice(2))}
        </h1>,
      );
    else out.push(<p key={key}>{inline(line)}</p>);
  }
  endList();
  return out;
}

/** One legal text in the app's language. */
export function LegalText({ name, className }: { name: LegalDocument; className?: string }) {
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
  return (
    <div className={cx('flex flex-col gap-3 text-primary-text', className)}>{blocks(text)}</div>
  );
}
