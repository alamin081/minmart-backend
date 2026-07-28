import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';
import { FieldDataType } from '../enums/field-data-type.enum';

/**
 * Core validation logic for custom field values based on their data type.
 * Returns an error message string if invalid, or null if valid.
 */
export function validateCustomFieldValue(dataType: FieldDataType, value: any): string | null {
  // If undefined, null, or empty string, we consider it valid (optional field)
  if (value === undefined || value === null || value === '') {
    return null;
  }

  // Ensure value is a string before validating, since DTO receives it as a string
  const strValue = String(value);

  switch (dataType) {
    case FieldDataType.TEXT:
    case FieldDataType.RICH_TEXT:
      // Basic string check is enough, empty is already handled
      return null;

    case FieldDataType.NUMBER:
      if (isNaN(Number(strValue)) || strValue.trim() === '') {
        return 'Number টাইপের জন্য শুধু সঠিক সংখ্যা দিন';
      }
      return null;

    case FieldDataType.BOOLEAN:
      const lowerVal = strValue.toLowerCase();
      if (!['true', 'false', '1', '0'].includes(lowerVal)) {
        return 'Boolean টাইপের জন্য শুধু true/false বা 1/0 দিন';
      }
      return null;

    case FieldDataType.DATE:
      const date = new Date(strValue);
      if (isNaN(date.getTime())) {
        return 'সঠিক তারিখ দিন (যেমন YYYY-MM-DD)';
      }
      return null;

    case FieldDataType.URL:
      try {
        new URL(strValue);
        return null;
      } catch (e) {
        return 'সঠিক URL দিন (যেমন https://example.com)';
      }

    case FieldDataType.LIST:
      try {
        const parsed = JSON.parse(strValue);
        if (!Array.isArray(parsed)) {
          return 'List টাইপের জন্য সঠিক JSON Array দিন (যেমন ["A", "B"])';
        }
        return null;
      } catch (e) {
        return 'List টাইপের জন্য সঠিক JSON Array দিন (যেমন ["A", "B"])';
      }

    case FieldDataType.KEY_VALUE_LIST:
      try {
        const parsed = JSON.parse(strValue);
        if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
          return 'Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})';
        }
        return null;
      } catch (e) {
        return 'Key-Value টাইপের জন্য সঠিক JSON Object দিন (যেমন {"key": "value"})';
      }

    case FieldDataType.IMAGE:
      // Valid if it's a URL or relative path (starts with / or has an extension)
      if (strValue.startsWith('http://') || strValue.startsWith('https://') || strValue.startsWith('/')) {
        return null;
      }
      return 'Image টাইপের জন্য সঠিক URL বা পাথ দিন';

    default:
      return null;
  }
}

@ValidatorConstraint({ name: 'isValidCustomFieldValue', async: false })
export class IsValidCustomFieldValueConstraint implements ValidatorConstraintInterface {
  validate(value: any, args: ValidationArguments) {
    const object = args.object as any;
    const dataType: FieldDataType = object.data_type;

    // If data_type is missing or invalid, let the @IsEnum(FieldDataType) decorator catch it first.
    if (!dataType || !Object.values(FieldDataType).includes(dataType)) {
      return true;
    }

    const errorMessage = validateCustomFieldValue(dataType, value);
    if (errorMessage) {
      // Store the dynamic error message to be used in defaultMessage
      (args.object as any).__customFieldValidationError = errorMessage;
      return false;
    }

    return true;
  }

  defaultMessage(args: ValidationArguments) {
    const object = args.object as any;
    return object.__customFieldValidationError || 'ভুল ভ্যালু দেওয়া হয়েছে';
  }
}

export function IsValidCustomFieldValue(validationOptions?: ValidationOptions) {
  return function (object: Object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsValidCustomFieldValueConstraint,
    });
  };
}
