import { inline, parse } from './markdown';

describe('markdown', () => {
  it('shouldMakeHeadingsParagraphsAndListsWhenTheTextHasThem', () => {
    const blocks = parse('# Done\n\nGoal: keep it.\nSecond line.\n\n1. one\n2. two\n\n- a\n- b');
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'list', 'list']);
    expect(blocks[1]).toEqual({ kind: 'paragraph', inline: [{ kind: 'text', text: 'Goal: keep it. Second line.' }] });
    expect(blocks[2]).toMatchObject({ ordered: true }); expect((blocks[2] as any).items).toHaveLength(2);
    expect(blocks[3]).toMatchObject({ ordered: false });
  });

  it('shouldKeepCodeLinesAsTheyAreWhenFencedOrIndented', () => {
    expect(parse('```\n# not a heading\n- not a list\n```')).toEqual([{ kind: 'code', text: '# not a heading\n- not a list' }]);
    expect(parse('before\n\n    Qué repasar\n    Antes: 3\n\nafter').map((b) => b.kind)).toEqual(['paragraph', 'code', 'paragraph']);
    expect((parse('    a\n\n    b')[0] as any).text).toBe('a\nb');
  });

  it('shouldMarkCodeAndBoldInsideTextWhenQuotedWithBackticksOrStars', () => {
    expect(inline('use `x` and **now**, not `` or **')).toEqual([
      { kind: 'text', text: 'use ' }, { kind: 'code', text: 'x' }, { kind: 'text', text: ' and ' }, { kind: 'strong', text: 'now' }, { kind: 'text', text: ', not `` or **' }]);
  });

  it('shouldFoldAnIndentedLineIntoTheListItemAboveIt', () => {
    const list = parse('- first\n  more of first\n- second')[0] as any;
    expect(list.items).toHaveLength(2);
    expect(list.items[0].map((p: any) => p.text).join('')).toBe('first more of first');
  });

  it('shouldNeverTurnTextIntoMarkupWhenItLooksLikeHtml', () => {
    const [block] = parse('<img src=x onerror=alert(1)> and <script>x</script>');
    expect(block).toEqual({ kind: 'paragraph', inline: [{ kind: 'text', text: '<img src=x onerror=alert(1)> and <script>x</script>' }] });
  });
});
