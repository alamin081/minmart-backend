/**
 * B7b-1 — rich-text sanitizer and the per-table row rules (stored XSS).
 * Real sanitize-html; no mocks.
 */

import {
  LOOKS_LIKE_HTML,
  RICH_TEXT_FIELD_KEYS,
  sanitizeHtmlFragment,
  sanitizeLayoutConfig,
  sanitizeRichText,
} from '../rich-text.sanitizer';
import { sanitizeRow } from '../rich-text.subscriber';

const s = (html: string) => sanitizeRichText(html) as string;

/** Nothing executable may survive: no script/handler/js-URL/active embed in the output. */
function assertInert(out: string) {
  expect(out).not.toMatch(/<\s*script/i);
  expect(out).not.toMatch(/\son[a-z]+\s*=/i);
  expect(out).not.toMatch(/javascript\s*:/i);
  expect(out).not.toMatch(/vbscript\s*:/i);
  expect(out).not.toMatch(/<\s*(iframe|object|embed|form|input|svg|math|style|link|meta|base|template)\b/i);
  expect(out).not.toMatch(/data\s*:\s*text\/html/i);
  expect(out).not.toMatch(/expression\s*\(|url\s*\(/i);
  expect(out).not.toMatch(/\sclass\s*=/i);
}

describe('sanitizeRichText — malicious payloads are neutralised', () => {
  it.each([
    ['script tag', '<p>hi</p><script>alert(1)</script>'],
    ['script, mixed case + spaces', '<ScRiPt >fetch("/api/v1/auth/refresh")</sCrIpT >'],
    ['img onerror', '<img src=x onerror="alert(1)">'],
    ['img onerror, no quotes', '<img src=x onerror=alert(document.cookie)>'],
    ['svg onload', '<svg onload=alert(1)><circle/></svg>'],
    ['body onload', '<body onload=alert(1)>'],
    ['a javascript:', '<a href="javascript:alert(1)">click</a>'],
    ['a javascript: entity-encoded', '<a href="&#106;avascript:alert(1)">x</a>'],
    ['a javascript: with tab', '<a href="java\tscript:alert(1)">x</a>'],
    ['a vbscript:', '<a href="vbscript:msgbox(1)">x</a>'],
    ['a data:text/html', '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>'],
    ['img data: URL', '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">'],
    ['img javascript: src', '<img src="javascript:alert(1)">'],
    ['iframe', '<iframe src="https://evil.example"></iframe>'],
    ['iframe srcdoc', '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ['object/embed', '<object data="x.swf"></object><embed src="x.swf">'],
    ['form + input (phishing)', '<form action="https://evil.example"><input name="password"></form>'],
    ['style tag', '<style>body{display:none}</style><p>x</p>'],
    ['link / meta refresh / base', '<link rel=stylesheet href=//evil><meta http-equiv="refresh" content="0;url=//evil"><base href="//evil/">'],
    ['style url()', '<p style="background-color: url(javascript:alert(1))">x</p>'],
    ['style expression()', '<p style="color: expression(alert(1))">x</p>'],
    ['tailwind overlay class (UI redress)', '<div class="fixed inset-0 z-50 bg-white">Log in again</div>'],
    ['template', '<template><img src=x onerror=alert(1)></template>'],
    ['math', '<math><mtext><img src=x onerror=alert(1)></mtext></math>'],
    ['nested breakout', '<p><<script>script>alert(1)<</script>/script></p>'],
    ['comment trick', '<!--<img src="--><img src=x onerror=alert(1)//">'],
  ])('%s', (_name, payload) => {
    assertInert(s(payload));
  });

  it('the protocol-relative trick is refused for images', () => {
    expect(s('<img src="//evil.example/x.png">')).not.toContain('evil.example');
  });

  it('script content is dropped, not shown as text', () => {
    expect(s('<p>ok</p><script>alert("pwned")</script>')).toBe('<p>ok</p>');
  });
});

describe('sanitizeRichText — legitimate formatting is preserved', () => {
  it('headings, paragraphs, emphasis, lists, tables, code, quotes', () => {
    const html =
      '<h2>Usage</h2><p>Use <strong>twice</strong> a <em>day</em>.</p><ul><li>Rinse</li><li>Dry</li></ul>' +
      '<table><thead><tr><th colspan="2">Size</th></tr></thead><tbody><tr><td>1 kg</td><td>৳ 120</td></tr></tbody></table>' +
      '<blockquote>Note</blockquote><pre><code>x &lt; 2</code></pre><p>H<sub>2</sub>O · m<sup>2</sup></p>';
    expect(s(html)).toBe(html);
  });

  it('safe links keep href; target=_blank gets rel="noopener noreferrer nofollow"', () => {
    expect(s('<a href="https://minmart.com/help" target="_blank">help</a>')).toBe(
      '<a href="https://minmart.com/help" target="_blank" rel="noopener noreferrer nofollow">help</a>',
    );
    expect(s('<a href="mailto:help@minmart.com">mail</a>')).toBe('<a href="mailto:help@minmart.com">mail</a>');
    expect(s('<a href="tel:+8801700000000">call</a>')).toBe('<a href="tel:+8801700000000">call</a>');
  });

  it('a hostile target is dropped; a hostile rel cannot keep window.opener', () => {
    expect(s('<a href="https://x.example" target="evilframe">x</a>')).toBe('<a href="https://x.example">x</a>');
    expect(s('<a href="https://x.example" target="_blank" rel="opener">x</a>')).toContain('rel="noopener noreferrer nofollow"');
  });

  it('https images keep src/alt/size', () => {
    const img = '<img src="https://minmart.s3.ap-south-1.amazonaws.com/p/1.jpg" alt="rice" width="200" height="100" />';
    expect(s(img)).toBe(img);
  });

  it('safe inline styles survive; unsafe values are dropped', () => {
    expect(s('<p style="color:#c00;text-align:center;font-size:14px;font-weight:bold">x</p>')).toBe(
      '<p style="color:#c00;text-align:center;font-size:14px;font-weight:bold">x</p>',
    );
    expect(s('<span style="color:red;position:fixed;top:0">x</span>')).toBe('<span style="color:red">x</span>');
  });

  it('Bangla text and entities are kept, without double-encoding', () => {
    expect(s('<p>চাল &amp; ডাল</p>')).toBe('<p>চাল &amp; ডাল</p>');
  });

  it('is idempotent: sanitizing twice changes nothing (no double-encoding on re-save)', () => {
    const once = s('<p>A &amp; B &lt; C</p><a href="https://x.example" target="_blank">l</a><img src=x onerror=1>');
    expect(s(once)).toBe(once);
  });
});

describe('plain text is stored exactly as typed (the storefront renders it escaped)', () => {
  it.each([
    'Premium quality Miniket rice from Bangladesh',
    'Rice & Beans — 5 kg',
    'a < b',
    'চাল ১ কেজি',
    '',
  ])('%p unchanged', (text) => {
    expect(LOOKS_LIKE_HTML.test(text)).toBe(false);
    expect(sanitizeRichText(text)).toBe(text);
  });

  it('null / undefined / non-strings pass through', () => {
    expect(sanitizeRichText(null)).toBeNull();
    expect(sanitizeRichText(undefined)).toBeUndefined();
    expect(sanitizeRichText(5 as unknown as string)).toBe(5);
  });

  it('text the storefront takes for HTML stays HTML after sanitizing, so customers never see "&lt;"', () => {
    const out = s('a < b and c > d');
    expect(out).toBe('<p>a &lt; b and c &gt; d</p>');
    expect(LOOKS_LIKE_HTML.test(out)).toBe(true); // storefront keeps HTML mode → browser shows "a < b and c > d"
    expect(s(out)).toBe(out); // stable on re-save
  });

  it('escaped markup can never be decoded back into a live tag', () => {
    const out = s('<x>&lt;img src=x onerror=alert(1)&gt;</x>');
    expect(out).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>'); // inert text, shown literally
    expect(out).not.toMatch(/<img/i);
  });

  it('uses exactly the storefront\'s HTML test (/<[^>]+>/) — the two can never disagree', () => {
    expect(LOOKS_LIKE_HTML.source).toBe('<[^>]+>');
  });
});

describe('sanitizeLayoutConfig — every section content', () => {
  it('HTML_BLOCK and any other section with string content is sanitized; other sections untouched', () => {
    const layout = {
      sections: [
        { key: 'h', type: 'HTML_BLOCK', content: '<p>ok</p><script>x</script>' },
        { key: 'f', type: 'FIELD_LIST', fields: ['brand'] },
        { key: 'x', type: 'SOMETHING_NEW', content: '<img src=x onerror=1>' },
      ],
    };
    sanitizeLayoutConfig(layout);
    expect(layout.sections[0].content).toBe('<p>ok</p>');
    expect(layout.sections[1]).toEqual({ key: 'f', type: 'FIELD_LIST', fields: ['brand'] });
    assertInert(layout.sections[2].content as string);
  });

  it('missing / malformed layouts are left alone', () => {
    expect(sanitizeLayoutConfig(null)).toBeNull();
    expect(sanitizeLayoutConfig({})).toEqual({});
    expect(sanitizeLayoutConfig({ sections: 'nope' })).toEqual({ sections: 'nope' });
  });
});

describe('sanitizeRow — per-table rules used by the subscriber', () => {
  const evil = '<p>x</p><img src=x onerror=alert(1)>';

  it('products: the four rich-text columns are sanitized; other columns untouched', () => {
    const row = { name: '<b>n</b>', description: evil, ingredients: evil, usage_instruction: evil, disclaimer: evil, meta_title: evil };
    sanitizeRow('products', row);
    for (const c of ['description', 'ingredients', 'usage_instruction', 'disclaimer'] as const) assertInert(row[c]);
    expect(row.name).toBe('<b>n</b>'); // rendered as text by the storefront
    expect(row.meta_title).toBe(evil); // not rendered as HTML (out of scope, unchanged)
  });

  it('products: a partial update set only touches what it contains', () => {
    const row: Record<string, unknown> = { description: evil };
    sanitizeRow('products', row);
    expect(Object.keys(row)).toEqual(['description']);
  });

  it('custom attribute: RICH_TEXT value sanitized', () => {
    const row = { field_key: 'care_notes', data_type: 'RICH_TEXT', value: evil };
    sanitizeRow('product_custom_attributes', row);
    assertInert(row.value);
  });

  it.each([...RICH_TEXT_FIELD_KEYS])('custom attribute keyed %p is sanitized even when typed TEXT (rendered as rich text by key)', (key) => {
    const row = { field_key: key, data_type: 'TEXT', value: evil };
    sanitizeRow('product_custom_attributes', row);
    assertInert(row.value);
  });

  it('custom attribute: plain TEXT with another key is stored as typed', () => {
    const row = { field_key: 'origin', data_type: 'TEXT', value: '<b>Bogura</b>' };
    sanitizeRow('product_custom_attributes', row);
    expect(row.value).toBe('<b>Bogura</b>'); // rendered escaped as text
  });

  it('custom attribute: a partial update without type information is sanitized (fail safe)', () => {
    const row = { value: evil };
    sanitizeRow('product_custom_attributes', row);
    assertInert(row.value);
  });

  it.each(['product_display_configs', 'product_type_templates'])('%s: layout_config section content sanitized', (table) => {
    const row = { layout_config: { sections: [{ type: 'HTML_BLOCK', content: evil }] } };
    sanitizeRow(table, row);
    assertInert(row.layout_config.sections[0].content);
  });

  it('other tables are never touched', () => {
    const row = { description: evil };
    sanitizeRow('categories', row);
    expect(row.description).toBe(evil);
  });
});

describe('sanitizeHtmlFragment', () => {
  it('always sanitizes, even without a tag (used for HTML-by-type values)', () => {
    expect(sanitizeHtmlFragment('a & b')).toBe('a &amp; b');
  });
});
