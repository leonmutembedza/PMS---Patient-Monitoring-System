import type { ReactNode } from "react";

function renderInline(text: string): ReactNode[] {
  const tokenPattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*]+\*|_[^_]+_)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) nodes.push(text.slice(lastIndex, index));
    const token = match[0];
    const content = token.slice(token.startsWith("**") || token.startsWith("__") || token.startsWith("``") ? 2 : 1, -(token.startsWith("**") || token.startsWith("__") ? 2 : 1));
    const key = `inline-${index}`;
    if (token.startsWith("**") || token.startsWith("__")) nodes.push(<strong key={key} className="font-semibold text-text-primary">{content}</strong>);
    else if (token.startsWith("`")) nodes.push(<code key={key} className="rounded bg-background/70 px-1 py-0.5 font-mono text-[0.9em]">{content}</code>);
    else nodes.push(<em key={key}>{content}</em>);
    lastIndex = index + token.length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

export function MarkdownMessage({ content }: { content: string }) {
  const lines = content.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) { index++; continue; }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      const className = level <= 2 ? "text-sm font-semibold text-text-primary" : "text-sm font-medium text-text-primary";
      blocks.push(<h4 key={`heading-${index}`} className={className}>{renderInline(heading[2].replace(/\s+#+$/, ""))}</h4>);
      index++;
      continue;
    }

    if (/^(?:-{2,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push(<hr key={`rule-${index}`} className="border-border" />);
      index++;
      continue;
    }

    if (line.startsWith("|") && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(splitTableRow(lines[index]));
        index++;
      }
      blocks.push(
        <div key={`table-${index}`} className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-surface-2"><tr>{headers.map((cell, cellIndex) => <th key={cellIndex} className="border-b border-border px-3 py-2 font-semibold text-text-primary">{renderInline(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex} className="even:bg-surface-2/50">{headers.map((_, cellIndex) => <td key={cellIndex} className="border-b border-border/70 px-3 py-2 align-top">{renderInline(row[cellIndex] ?? "")}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const unordered = /^[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      const orderedList = Boolean(ordered);
      const items: string[] = [];
      while (index < lines.length) {
        const itemLine = lines[index].trim();
        const item = orderedList ? /^\d+[.)]\s+(.+)$/.exec(itemLine) : /^[-*+]\s+(.+)$/.exec(itemLine);
        if (!item) break;
        items.push(item[1]);
        index++;
      }
      const List = orderedList ? "ol" : "ul";
      blocks.push(<List key={`list-${index}`} className={`${orderedList ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item)}</li>)}</List>);
      continue;
    }

    const paragraph: string[] = [line];
    index++;
    while (index < lines.length && lines[index].trim() &&
      !/^(#{1,6})\s+/.test(lines[index].trim()) &&
      !/^(?:-{2,}|\*{3,}|_{3,})$/.test(lines[index].trim()) &&
      !/^[-*+]\s+/.test(lines[index].trim()) &&
      !/^\d+[.)]\s+/.test(lines[index].trim()) &&
      !(lines[index].trim().startsWith("|") && index + 1 < lines.length && isTableDivider(lines[index + 1]))) {
      paragraph.push(lines[index].trim());
      index++;
    }
    blocks.push(<p key={`paragraph-${index}`} className="leading-5">{renderInline(paragraph.join(" "))}</p>);
  }

  return <div className="space-y-2 break-words">{blocks}</div>;
}
