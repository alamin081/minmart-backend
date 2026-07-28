/**
 * Layout section types — determines how a section block is rendered.
 */
export enum SectionType {
  /** Renders a list of toggled fields via the field renderer registry */
  FIELD_LIST = 'FIELD_LIST',
  /** Free-form admin-authored rich text (sanitized HTML) */
  HTML_BLOCK = 'HTML_BLOCK',
  /** Pulls from product_related_products and renders product cards */
  RELATED_PRODUCTS = 'RELATED_PRODUCTS',
}
