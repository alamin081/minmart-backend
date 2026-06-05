import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

/**
 * Validates that compare_at_price >= price (MRP must be >= selling price).
 * Skips validation if either value is not provided (both are optional).
 */
@ValidatorConstraint({ name: 'isValidComparePrice', async: false })
export class IsValidComparePriceConstraint implements ValidatorConstraintInterface {
  validate(compareAtPrice: number, args: ValidationArguments): boolean {
    const object = args.object as any;
    const price = object.price;

    // If compare_at_price is not provided, it's valid (optional field)
    if (compareAtPrice === undefined || compareAtPrice === null) {
      return true;
    }

    // If price is not provided, we can't validate — will be caught by @IsNotEmpty on price
    if (price === undefined || price === null) {
      return true;
    }

    // compare_at_price (MRP) must be >= selling price
    return compareAtPrice >= price;
  }

  defaultMessage(args: ValidationArguments): string {
    const object = args.object as any;
    return `Compare at price (${args.value}) must be greater than or equal to selling price (${object.price})`;
  }
}

/**
 * Custom decorator: @IsValidComparePrice()
 * Ensures MRP/compare_at_price is not less than the selling price.
 */
export function IsValidComparePrice(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsValidComparePriceConstraint,
    });
  };
}
