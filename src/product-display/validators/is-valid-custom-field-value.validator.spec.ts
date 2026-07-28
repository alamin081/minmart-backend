import { validateCustomFieldValue } from './is-valid-custom-field-value.validator';
import { FieldDataType } from '../enums/field-data-type.enum';

describe('validateCustomFieldValue', () => {
  it('should return null for undefined, null, or empty string', () => {
    expect(validateCustomFieldValue(FieldDataType.NUMBER, undefined)).toBeNull();
    expect(validateCustomFieldValue(FieldDataType.URL, null)).toBeNull();
    expect(validateCustomFieldValue(FieldDataType.DATE, '')).toBeNull();
  });

  describe('TEXT & RICH_TEXT', () => {
    it('should return null for any valid string', () => {
      expect(validateCustomFieldValue(FieldDataType.TEXT, 'Hello World')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.RICH_TEXT, '<p>Test</p>')).toBeNull();
    });
  });

  describe('NUMBER', () => {
    it('should return null for valid numbers', () => {
      expect(validateCustomFieldValue(FieldDataType.NUMBER, '123')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.NUMBER, '12.34')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.NUMBER, 123)).toBeNull();
    });

    it('should return error for invalid numbers', () => {
      expect(validateCustomFieldValue(FieldDataType.NUMBER, 'abc')).toBe('Number টাইপের জন্য শুধু সঠিক সংখ্যা দিন');
      expect(validateCustomFieldValue(FieldDataType.NUMBER, ' ')).toBe('Number টাইপের জন্য শুধু সঠিক সংখ্যা দিন');
    });
  });

  describe('BOOLEAN', () => {
    it('should return null for valid booleans', () => {
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, 'true')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, 'false')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, '1')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, '0')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, true)).toBeNull();
    });

    it('should return error for invalid booleans', () => {
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, 'yes')).toBe('Boolean টাইপের জন্য শুধু true/false বা 1/0 দিন');
      expect(validateCustomFieldValue(FieldDataType.BOOLEAN, 'abc')).toBe('Boolean টাইপের জন্য শুধু true/false বা 1/0 দিন');
    });
  });

  describe('DATE', () => {
    it('should return null for valid dates', () => {
      expect(validateCustomFieldValue(FieldDataType.DATE, '2023-12-01')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.DATE, '2023-12-01T12:00:00Z')).toBeNull();
    });

    it('should return error for invalid dates', () => {
      expect(validateCustomFieldValue(FieldDataType.DATE, 'not-a-date')).toBe('সঠিক তারিখ দিন (যেমন YYYY-MM-DD)');
    });
  });

  describe('URL', () => {
    it('should return null for valid URLs', () => {
      expect(validateCustomFieldValue(FieldDataType.URL, 'https://example.com')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.URL, 'http://test.com/path?q=1')).toBeNull();
    });

    it('should return error for invalid URLs', () => {
      expect(validateCustomFieldValue(FieldDataType.URL, 'example.com')).toBe('সঠিক URL দিন (যেমন https://example.com)');
      expect(validateCustomFieldValue(FieldDataType.URL, 'not-a-url')).toBe('সঠিক URL দিন (যেমন https://example.com)');
    });
  });

  describe('LIST', () => {
    it('should return null for valid JSON arrays', () => {
      expect(validateCustomFieldValue(FieldDataType.LIST, '["Item 1", "Item 2"]')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.LIST, '[1, 2, 3]')).toBeNull();
    });

    it('should return error for invalid JSON arrays', () => {
      expect(validateCustomFieldValue(FieldDataType.LIST, '{"key": "value"}')).toBe('List টাইপের জন্য সঠিক JSON Array দিন (যেমন ["A", "B"])');
      expect(validateCustomFieldValue(FieldDataType.LIST, 'not json')).toBe('List টাইপের জন্য সঠিক JSON Array দিন (যেমন ["A", "B"])');
    });
  });

  describe('KEY_VALUE_LIST', () => {
    it('should return null for valid JSON objects', () => {
      expect(validateCustomFieldValue(FieldDataType.KEY_VALUE_LIST, '{"key1": "value1", "key2": "value2"}')).toBeNull();
    });

    it('should return error for invalid JSON objects', () => {
      expect(validateCustomFieldValue(FieldDataType.KEY_VALUE_LIST, '["Item 1", "Item 2"]')).toBe('Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})');
      expect(validateCustomFieldValue(FieldDataType.KEY_VALUE_LIST, '"just a string"')).toBe('Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})');
      expect(validateCustomFieldValue(FieldDataType.KEY_VALUE_LIST, 'null')).toBe('Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})');
      expect(validateCustomFieldValue(FieldDataType.KEY_VALUE_LIST, 'invalid json')).toBe('Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})');
    });
  });

  describe('IMAGE', () => {
    it('should return null for valid image paths or URLs', () => {
      expect(validateCustomFieldValue(FieldDataType.IMAGE, 'https://example.com/img.png')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.IMAGE, 'http://example.com/img.jpg')).toBeNull();
      expect(validateCustomFieldValue(FieldDataType.IMAGE, '/uploads/img.png')).toBeNull();
    });

    it('should return error for invalid image paths', () => {
      expect(validateCustomFieldValue(FieldDataType.IMAGE, 'img.png')).toBe('Image টাইপের জন্য সঠিক URL বা পাথ দিন');
      expect(validateCustomFieldValue(FieldDataType.IMAGE, 'uploads/img.png')).toBe('Image টাইপের জন্য সঠিক URL বা পাথ দিন');
    });
  });
});
