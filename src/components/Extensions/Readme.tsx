import { useMemo, type ReactNode } from 'react';

export function openExternal(url: string) {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password) return;
    if (window.electronAPI?.openExternal) void window.electronAPI.openExternal(target.href);
    else window.open(target.href, '_blank', 'noopener,noreferrer');
  } catch { /* Bare and relative links have no trusted base. */ }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  if (text.length > 8192) return [text];
  // Convert HTML <img src="…"> to markdown images, then drop remaining tags.
  const cleaned = text
    .replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, '![]($1)')
    .replace(/<[^>]+>/g, '');

  const nodes: ReactNode[] = [];
  const pattern =
    /(!\[[^\]]*\]\([^)]+\))|(\[[^\]]+\]\([^)]+\))|(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(cleaned)) !== null) {
    if (match.index > last) nodes.push(cleaned.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${i++}`;
    if (token.startsWith('![')) {
      const m = token.match(/^!\[([^\]]*)\]\(([^)\s]+)/);
      if (m && /^https:\/\//i.test(m[2])) {
        nodes.push(
          <button key={key} title={m[2]} onClick={() => openExternal(m[2])}
            className="text-forge-text-dim hover:underline">{m[1] || 'Ver imagen'}</button>,
        );
      }
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)\s]+)/);
      if (m) {
        nodes.push(
          <a
            key={key}
            href="#" title={m[2]}
            onClick={(e) => {
              e.preventDefault();
              openExternal(m[2]);
            }}
            className="text-forge-accent hover:underline"
          >
            {renderInline(m[1], key)}
          </a>,
        );
      }
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="px-1 py-0.5 rounded bg-forge-input text-[0.92em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="text-forge-text-strong">
          {renderInline(token.slice(2, -2), key)}
        </strong>,
      );
    } else {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    }
    last = match.index + token.length;
  }
  if (last < cleaned.length) nodes.push(cleaned.slice(last));
  return nodes;
}

export function MarkdownView({ source }: { source: string }) {
  const blocks = useMemo(() => {
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    if (lines.length > 5000 || source.length > 200_000)
      return <pre className="whitespace-pre-wrap break-words leading-relaxed">{source}</pre>;
    const out: ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // Fenced code block
      const fence = line.match(/^```/);
      if (fence) {
        const code: string[] = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) {
          code.push(lines[i]);
          i++;
        }
        i++; // closing fence
        out.push(
          <pre
            key={key++}
            className="my-2 p-3 rounded bg-forge-input/80 border border-forge-border/50 overflow-x-auto text-[12px] leading-relaxed"
          >
            <code>{code.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // Heading
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        const sizes = ['text-[20px]', 'text-[17px]', 'text-[15px]', 'text-[13px]', 'text-[12px]', 'text-[12px]'];
        out.push(
          <div
            key={key++}
            className={`${sizes[level - 1]} font-semibold text-forge-text-strong mt-4 mb-1.5 ${level <= 2 ? 'pb-1 border-b border-forge-border/40' : ''}`}
          >
            {renderInline(heading[2], `h${key}`)}
          </div>,
        );
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\s*[-*_]){3,}\s*$/.test(line)) {
        out.push(<hr key={key++} className="my-3 border-forge-border/50" />);
        i++;
        continue;
      }

      // Blockquote
      if (/^\s*>/.test(line)) {
        const quote: string[] = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push(
          <blockquote
            key={key++}
            className="my-2 pl-3 border-l-2 border-forge-accent/50 text-forge-text/70"
          >
            {renderInline(quote.join(' '), `q${key}`)}
          </blockquote>,
        );
        continue;
      }

      // List (unordered / ordered)
      if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
          i++;
        }
        out.push(
          <ul key={key++} className="my-2 pl-5 list-disc space-y-1">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item, `li${key}-${idx}`)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Paragraph — consume consecutive plain lines.
      const para: string[] = [line];
      i++;
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^(#{1,6}\s|```|\s*([-*+]|\d+\.)\s|\s*>)/.test(lines[i])
      ) {
        para.push(lines[i]);
        i++;
      }
      const content = renderInline(para.join(' '), `p${key}`);
      // Skip paragraphs that were pure HTML noise (badges wrapper, etc.).
      if (content.some((n) => typeof n !== 'string' || n.trim())) {
        out.push(
          <p key={key++} className="my-2 leading-relaxed">
            {content}
          </p>,
        );
      }
    }
    return out;
  }, [source]);

  return <div className="text-[13px] text-forge-text/85">{blocks}</div>;
}
