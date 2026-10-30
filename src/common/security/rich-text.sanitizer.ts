/**
 * ============================================================
 * B7b-1 — the one rich-text sanitizer
 * ============================================================
 *
 * Every admin-authored HTML value the storefront renders with
 * dangerouslySetInnerHTML goes through sanitizeRichText() before it is
 * stored: product description / ingredients / usage_instruction /
 * disclaimer, RICH_TEXT custom attributes (and custom attributes whose
 * key the storefront renders as rich text), and HTML_BLOCK section
 * content in display configs and templates. RichTextSubscriber applies
 * it to every ORM write, so no endpoint can bypass it.
 *
 * Allowlist: the one product-display already used for section.content,
 * tightened —
 *   - no `class`: the page ships Tailwind, so `class="fixed inset-0 …"`
 *     could lay a fake UI over the whole storefront;
 *   - style values must be plain colours, lengths or keywords — no
 *     url(), expression(), var() or anything else;
 *   - links: http, https, mailto, tel only; target="_blank" always gets
 *     rel="noopener noreferrer nofollow";
 *   - images: http/https only (no data:, no javascript:).
 * Scripts, styles, iframes, objects, forms, event-handler attributes and
 * unknown tags are removed (their text is kept for harmless tags only).
 *
 * Plain text is NOT touched: a value with no tag, judged exactly as the
 * storefront judges it (/<[^>]+>/), is rendered as escaped text, so
 * encoding it here would show "&amp;" to customers. Only values the
 * storefront will treat as HTML are sanitized.
 */

import * as sanitizeHtml from 'sanitize-html';

/** The storefront's own test for "this is HTML" (RichTextBlock). Keep them identical. */
export const LOOKS_LIKE_HTML = /<[^>]+>/;

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|hsla?\(\s*[\d.\s,%deg]+\)|[a-z]{3,20})$/i;
const SAFE_LENGTH = /^(\d{1,3}(\.\d{1,2})?(px|em|rem|%|pt)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i;
const SAFE_WEIGHT = /^(normal|bold|bolder|lighter|[1-9]00)$/i;
const SAFE_ALIGN = /^(left|right|center|justify|start|end)$/i;

export const RICH_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'br', 'hr',
    'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins',
    'ul', 'ol', 'li',
    'a', 'img',
    'blockquote', 'pre', 'code',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'div', 'span',
    'sub', 'sup',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'width', 'height'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
    '*': ['style'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  allowedStyles: {
    '*': {
      color: [SAFE_COLOR],
      'background-color': [SAFE_COLOR],
      'text-align': [SAFE_ALIGN],
      'font-size': [SAFE_LENGTH],
      'font-weight': [SAFE_WEIGHT],
    },
  },
  // Dropped with their content, not unwrapped into visible text.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'template', 'svg', 'math'],
  transformTags: {
    a: (tagName, attribs) => {
      const out: Record<string, string> = { ...attribs };
      if (out.target && out.target !== '_blank' && out.target !== '_self') delete out.target;
      if (out.target === '_blank') out.rel = 'noopener noreferrer nofollow';
      return { tagName, attribs: out };
    },
  },
};

/** Sanitize HTML for storage. Always sanitizes (use for values that are HTML by type). */
export function sanitizeHtmlFragment(html: string): string {
  return sanitizeHtml(html, RICH_TEXT_OPTIONS);
}

/**
 * Sanitize a rich-text value the storefront may render as HTML.
 * null / undefined / non-strings pass through unchanged; plain text
 * (no tag) is stored as typed; anything with a tag is sanitized.
 */
export function sanitizeRichText<T>(value: T): T {
  if (typeof value !== 'string' || !LOOKS_LIKE_HTML.test(value)) return value;
  const out = sanitizeHtmlFragment(value);
  // Text the storefront took for HTML (e.g. "a < b and c > d") can come
  // out with entities but no tag. The storefront would then switch to
  // plain-text mode and show "&lt;" literally. Wrapping keeps it HTML so
  // the browser decodes the (already safe) entities. Never decode here:
  // "&lt;img onerror…&gt;" would turn back into a live tag.
  if (!LOOKS_LIKE_HTML.test(out) && out.includes('&')) return `<p>${out}</p>` as unknown as T;
  return out as unknown as T;
}

/** Product columns the storefront renders with dangerouslySetInnerHTML. */
export const PRODUCT_RICH_TEXT_COLUMNS = ['description', 'ingredients', 'usage_instruction', 'disclaimer'] as const;

/**
 * Field keys the storefront renders as rich text BY KEY, whatever their
 * data_type (fieldRenderers.tsx FIELD_RENDERERS). A custom attribute
 * with one of these keys is sanitized even when typed TEXT.
 */
export const RICH_TEXT_FIELD_KEYS: ReadonlySet<string> = new Set([
  ...PRODUCT_RICH_TEXT_COLUMNS,
  'warranty_details',
  'return_policy',
]);

/** Sanitize every section's `content` string in a layout_config ({ sections: [...] }). */
export function sanitizeLayoutConfig<T>(layout: T): T {
  const sections = (layout as { sections?: unknown } | null | undefined)?.sections;
  if (!Array.isArray(sections)) return layout;
  for (const section of sections) {
    if (section && typeof section === 'object' && typeof (section as { content?: unknown }).content === 'string') {
      // HTML_BLOCK is the type rendered as HTML today; any string content
      // is sanitized so a future renderer cannot reopen the hole.
      (section as { content: string }).content = sanitizeHtmlFragment((section as { content: string }).content);
    }
  }
  return layout;
}
