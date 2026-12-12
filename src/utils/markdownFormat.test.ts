import { describe, expect, it } from 'vitest';
import { formatMarkdownForSave } from './markdownFormat';

describe('formatMarkdownForSave', () => {
  it('unwraps a single pasted indented line between paragraph lines so it is not an indented code block', () => {
    const input = [
      'void main()',
      '{',
      '',
      '    printf("Hello, Markdown.");',
      '',
      '}',
      '',
    ].join('\n');

    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out).toContain('printf("Hello, Markdown.");');
    expect(out).not.toMatch(/\n {4}printf/);
  });

  it('preserves contiguous indented lines as an indented code block', () => {
    const input = ['before', '', '    a', '    b', '', 'after', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out).toMatch(/\n {4}a\n {4}b\n/);
  });

  it('strips one tab indent for an orphan indented line', () => {
    const input = ['text', '\tcode line', 'text', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out).toContain('code line');
    expect(out).not.toContain('\tcode line');
  });

  it('does not insert a blank line between a parent list item and a nested list item', () => {
    const input = ['- UI', '    - child one', '    - child two', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('- UI\n    - child one\n    - child two');
  });

  it('keeps an empty ordered list item attached to the previous list during format-on-save', () => {
    const input = [
      '1. 基础：算力付费；',
      '2. 进阶：可靠性保障 SLA 付费；',
      '3. ',
      '',
    ].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('1. 基础：算力付费；\n2. 进阶：可靠性保障 SLA 付费；\n3.');
  });

  it('removes the blank line between a colon introduction and its list', () => {
    const input = [
      '商业模式：',
      '',
      '- 软件订阅：按节点、GPU、模型数量或并发规模。',
      '- 部署服务：PoC、上线、迁移、性能调优。',
      '',
    ].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe([
      '商业模式：',
      '- 软件订阅：按节点、GPU、模型数量或并发规模。',
      '- 部署服务：PoC、上线、迁移、性能调优。',
    ].join('\n'));
  });

  it('renumbers indented ordered list items during format-on-save', () => {
    const input = ['10. parent', '    3. child one', '    9. child two', '11. next', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('1. parent\n    1. child one\n    2. child two\n2. next');
  });

  it('renumbers tight ordered markers during format-on-save', () => {
    const input = ['4.AI', '9.AIGC', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('1. AI\n2. AIGC');
  });

  it('renumbers tight ordered markers inside blockquotes during format-on-save', () => {
    const input = ['> 4.AI', '> 9.AIGC', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('> 1. AI\n> 2. AIGC');
  });

  it('preserves indented code lines that look like ordered lists', () => {
    const input = ['before', '', '    1. not a list', '    2. still code', '', 'after', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out).toContain('    1. not a list\n    2. still code');
  });

  it('renumbers ordered lists inside blockquotes during format-on-save', () => {
    const input = ['> 1. quote one', '> 3. quote two', '', '1. root', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out.trimEnd()).toBe('> 1. quote one\n> 2. quote two\n\n1. root');
  });

  it('preserves author markers in loose mode during format-on-save', () => {
    const input = ['1. first', '3. third', ''].join('\n');
    const out = formatMarkdownForSave(input, { orderedListMode: 'loose' });
    expect(out.trimEnd()).toBe('1. first\n3. third');
  });

  it('joins pipe table rows and normalizes Unicode dashes in separator rows', () => {
    const input = [
      '| 左对齐 | 居中 | 右对齐 |',
      '',
      '| ------- | ----- | — |',
      '',
      '| L | C | 1.0 |',
      '',
    ].join('\n');

    const out = formatMarkdownForSave(input, { orderedListMode: 'strict' });
    expect(out).toContain('| 左对齐 | 居中 | 右对齐 |');
    expect(out).toContain('| ------- | ----- | - |');
    expect(out).toContain('| L | C | 1.0 |');
    const lines = out.trimEnd().split('\n');
    const iHeader = lines.findIndex((l) => l.includes('左对齐'));
    const iSep = lines.findIndex((l) => l.includes('| -------'));
    const iData = lines.findIndex((l) => l.includes('| L |'));
    expect(iSep).toBe(iHeader + 1);
    expect(iData).toBe(iSep + 1);
  });
});

it('keeps leading code indentation when formatting a note with metadata', () => {
  const input = '---\ntitle: sample\n---\n\n    # example\n    9. literal\n';
  expect(formatMarkdownForSave(input)).toBe(input);
});

it('preserves a one-line code block at the start of a document', () => {
  expect(formatMarkdownForSave('    echo ok\n')).toBe('    echo ok\n');
});
