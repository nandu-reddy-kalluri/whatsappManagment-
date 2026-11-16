/**
 * Slate AST RichText to WhatsApp & Telegram Markdown Compiler
 *
 * Implements Section 5.1 of ADR-TYPEBOT-WAVE-4-INGRESS-ADAPTER.
 * Formats Typebot Slate rich text elements into WhatsApp-compatible markdown.
 */

export interface SlateLeaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  code?: boolean;
}

export interface SlateElement {
  type?: string;
  url?: string;
  children: Array<SlateLeaf | SlateElement>;
}

export type RichTextAst = Array<SlateElement | SlateLeaf>;

/**
 * Interpolates {{variable_name}} tokens using provided variable record.
 */
export function interpolateTypebotVariables(
  template: string,
  variables: Record<string, unknown> = {},
): string {
  if (!template || typeof template !== 'string') return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key) => {
    const val = variables[key];
    if (val === null || val === undefined) return '';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  });
}

function compileLeaf(leaf: SlateLeaf): string {
  let text = leaf.text ?? '';
  if (!text) return '';

  if (leaf.code) {
    return text.includes('\n') ? `\`\`\`${text}\`\`\`` : `\`${text}\``;
  }
  if (leaf.bold) {
    text = `*${text}*`;
  }
  if (leaf.italic) {
    text = `_${text}_`;
  }
  if (leaf.strikethrough) {
    text = `~${text}~`;
  }
  // leaf.underline is preserved as plain text because WhatsApp has no underline marker

  return text;
}

function compileNode(node: SlateElement | SlateLeaf): string {
  if ('text' in node && typeof node.text === 'string') {
    return compileLeaf(node as SlateLeaf);
  }

  const el = node as SlateElement;
  const childrenCompiled = (el.children || []).map(compileNode).join('');

  if (el.type === 'a' && el.url) {
    const label = childrenCompiled.trim() || el.url;
    return `[${label}](${el.url})`;
  }

  return childrenCompiled;
}

/**
 * Compiles Typebot Slate AST paragraphs into WhatsApp-compliant markdown string.
 */
export function compileSlateToWhatsAppMarkdown(
  richText: RichTextAst | string | undefined | null,
  variables: Record<string, unknown> = {},
): string {
  if (!richText) {
    return '';
  }

  if (typeof richText === 'string') {
    return interpolateTypebotVariables(richText, variables);
  }

  if (!Array.isArray(richText) || richText.length === 0) {
    return '';
  }

  const paragraphs: string[] = [];

  for (const block of richText) {
    const compiled = compileNode(block).trim();
    if (compiled) {
      paragraphs.push(compiled);
    }
  }

  const result = paragraphs.join('\n\n');
  return interpolateTypebotVariables(result, variables);
}

export const slateToWhatsAppMarkdown = compileSlateToWhatsAppMarkdown;
