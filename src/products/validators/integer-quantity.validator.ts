import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';
import { UnitType, INTEGER_ONLY_UNITS } from '../../common/enums/unit-type.enum';

/**
 * Validates that quantity is an integer when the unit type requires it.
 * Count/packaging units (pc, dozen, box, bottle, etc.) must have whole-number quantities.
 * Weight/volume units (kg, gm, ltr, ml) allow decimal quantities.
 */
@ValidatorConstraint({ name: 'isIntegerForUnit', async: false })
export class IsIntegerForUnitConstraint implements ValidatorConstraintInterface {
  validate(quantity: number, args: ValidationArguments): boolean {
    const object = args.object as any;
    const unit: UnitType = object.unit;

    // If unit is not provided, skip this validation
    if (!unit) return true;

    // If quantity is not provided, skip this validation
    if (quantity === undefined || quantity === null) return true;

    // Check if this unit requires integer quantities
    if (INTEGER_ONLY_UNITS.includes(unit)) {
      return Number.isInteger(quantity);
    }

    return true; // Decimals allowed for weight/volume units
  }

  defaultMessage(args: ValidationArguments): string {
    const object = args.object as any;
    return `Quantity must be a whole number for unit type "${object.unit}"`;
  }
}

/**
 * Custom decorator: @IsIntegerForUnit()
 * Apply to the `quantity` field — it checks the sibling `unit` field
 * and enforces integer-only for count/packaging units.
 */
export function IsIntegerForUnit(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsIntegerForUnitConstraint,
    });
  };
}
