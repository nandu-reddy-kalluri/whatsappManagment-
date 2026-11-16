import { describe, it, expect } from 'vitest';
import { slateToWhatsAppMarkdown, interpolateTypebotVariables } from './markdown';

describe('Typebot Markdown & Slate AST Compiler', () => {
  it('converts basic Slate paragraph with bold and italic marks', () => {
    const slateAst = [
      {
        type: 'p',
        children: [
          { text: 'Hello ' },
          { bold: true, text: 'World' },
          { text: ' and ' },
          { italic: true, text: 'Welcome' },
          { text: '!' },
        ],
      },
    ];

    const result = slateToWhatsAppMarkdown(slateAst);
    expect(result).toBe('Hello *World* and _Welcome_!');
  });

  it('handles inline code and strikethrough', () => {
    const slateAst = [
      {
        type: 'p',
        children: [
          { text: 'Use command ' },
          { code: true, text: 'npm run dev' },
          { text: ' or ' },
          { strikethrough: true, text: 'old command' },
        ],
      },
    ];

    const result = slateToWhatsAppMarkdown(slateAst);
    expect(result).toBe('Use command `npm run dev` or ~old command~');
  });

  it('converts hyperlinks into markdown url format', () => {
    const slateAst = [
      {
        type: 'p',
        children: [
          { text: 'Visit ' },
          {
            type: 'a',
            url: 'https://typebot.io',
            children: [{ text: 'Typebot Official Site' }],
          },
        ],
      },
    ];

    const result = slateToWhatsAppMarkdown(slateAst);
    expect(result).toBe('Visit [Typebot Official Site](https://typebot.io)');
  });

  it('interpolates variables inside slate text', () => {
    const slateAst = [
      {
        type: 'p',
        children: [
          { text: 'Hi {{name}}, your balance is {{balance}} USD.' },
        ],
      },
    ];

    const vars = { name: 'Alice', balance: 150 };
    const result = slateToWhatsAppMarkdown(slateAst, vars);
    expect(result).toBe('Hi Alice, your balance is 150 USD.');
  });

  it('safely handles missing variables with empty string', () => {
    const text = 'Hello {{unknown_var}}, welcome!';
    const interpolated = interpolateTypebotVariables(text, {});
    expect(interpolated).toBe('Hello , welcome!');
  });

  it('handles plain string input directly', () => {
    const result = slateToWhatsAppMarkdown('Plain text with {{foo}}', { foo: 'bar' });
    expect(result).toBe('Plain text with bar');
  });

  it('joins multiple paragraphs with double newlines', () => {
    const slateAst = [
      { type: 'p', children: [{ text: 'Paragraph 1' }] },
      { type: 'p', children: [{ text: 'Paragraph 2' }] },
    ];
    const result = slateToWhatsAppMarkdown(slateAst);
    expect(result).toBe('Paragraph 1\n\nParagraph 2');
  });
});
