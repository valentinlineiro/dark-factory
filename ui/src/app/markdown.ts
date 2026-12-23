// Markdown from a model, as data: headings, lists, code and paragraphs, with bold and `code` inside.
// Nothing becomes HTML: every piece of text stays text, so what a model writes can never run in the page.
export type Inline = { kind: 'text' | 'strong' | 'code'; text: string };
export type Block =
  | { kind: 'heading'; level: number; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string }
  | { kind: 'paragraph'; inline: Inline[] };

export function inline(text: string): Inline[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).filter(Boolean).map((part): Inline =>
    part.startsWith('`') && part.endsWith('`') && part.length > 2 ? { kind: 'code', text: part.slice(1, -1) }
      : part.startsWith('**') && part.endsWith('**') && part.length > 4 ? { kind: 'strong', text: part.slice(2, -2) }
      : { kind: 'text', text: part });
}

const BULLET = /^[-*] +(.*)$/, NUMBER = /^\d+[.)] +(.*)$/;

export function parse(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length) blocks.push({ kind: 'paragraph', inline: inline(paragraph.join(' ')) }); paragraph = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^```/.test(line)) { // fenced code, up to the closing fence or the end
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,6}) +(.*)$/.exec(line);
    if (heading) { flush(); blocks.push({ kind: 'heading', level: heading[1]!.length, inline: inline(heading[2]!.trim()) }); continue; }
    const item = BULLET.exec(line) ?? NUMBER.exec(line);
    if (item) {
      flush();
      const ordered = NUMBER.test(line), last = blocks.at(-1);
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(inline(item[1]!));
      else blocks.push({ kind: 'list', ordered, items: [inline(item[1]!)] });
      continue;
    }
    const last = blocks.at(-1);
    if (/^ {2,}\S/.test(line) && !paragraph.length && last?.kind === 'list') { // a continuation of the item above
      const items = last.items, tail = items[items.length - 1]!;
      items[items.length - 1] = [...tail, ...inline(` ${line.trim()}`)];
      continue;
    }
    if (/^( {4}|\t)\S/.test(line)) { // indented code: its lines stay as they are
      flush();
      const text = line.replace(/^( {4}|\t)/, '');
      if (last?.kind === 'code' && lines[i - 1] !== undefined && /^( {4}|\t|\s*$)/.test(lines[i - 1]!)) last.text += `\n${text}`;
      else blocks.push({ kind: 'code', text });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
