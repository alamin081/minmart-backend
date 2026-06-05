/**
 * Unit types for product variants
 * Organized by category for better maintainability
 */
export enum UnitType {
  // ========== WEIGHT ==========
  KG = 'kg',       // Kilogram
  GM = 'gm',       // Gram
  MG = 'mg',       // Milligram (for spices, supplements)

  // ========== VOLUME ==========
  LTR = 'ltr',     // Liter
  ML = 'ml',       // Milliliter

  // ========== COUNT ==========
  PC = 'pc',        // Piece
  DOZEN = 'dozen',  // Dozen (12 pieces)
  PAIR = 'pair',    // Pair (2 pieces)

  // ========== PACKAGING ==========
  PACK = 'pack',     // Generic pack (biscuits, chips)
  BOX = 'box',       // Box (eggs, pizza)
  BAG = 'bag',       // Bag (rice, flour)
  TRAY = 'tray',     // Tray (eggs, meat)
  CARTON = 'carton', // Carton (milk, juice)

  // ========== CONTAINERS ==========
  BOTTLE = 'bottle', // Bottle (water, juice, oil)
  CAN = 'can',       // Can (soft drinks, canned food)
  JAR = 'jar',       // Jar (pickles, jams)
  TUB = 'tub',       // Tub (ice cream, butter)

  // ========== SMALL PACKAGING ==========
  SACHET = 'sachet', // Sachet (shampoo, ketchup)
  POUCH = 'pouch',   // Pouch (juice, snacks)
  STRIP = 'strip',   // Strip (medicines, gum)

  // ========== GROUPING ==========
  BUNCH = 'bunch',   // Bunch (bananas, spinach, coriander)
  BUNDLE = 'bundle', // Bundle (vegetables)
  SET = 'set',       // Set (kitchen items)
}

/**
 * Unit categories for validation and display grouping
 */
export enum UnitCategory {
  WEIGHT = 'weight',
  VOLUME = 'volume',
  COUNT = 'count',
  PACKAGING = 'packaging',
}

/**
 * Map units to their categories
 */
export const UNIT_CATEGORY_MAP: Record<UnitType, UnitCategory> = {
  // Weight
  [UnitType.KG]: UnitCategory.WEIGHT,
  [UnitType.GM]: UnitCategory.WEIGHT,
  [UnitType.MG]: UnitCategory.WEIGHT,

  // Volume
  [UnitType.LTR]: UnitCategory.VOLUME,
  [UnitType.ML]: UnitCategory.VOLUME,

  // Count
  [UnitType.PC]: UnitCategory.COUNT,
  [UnitType.DOZEN]: UnitCategory.COUNT,
  [UnitType.PAIR]: UnitCategory.COUNT,

  // Packaging (all others)
  [UnitType.PACK]: UnitCategory.PACKAGING,
  [UnitType.BOX]: UnitCategory.PACKAGING,
  [UnitType.BAG]: UnitCategory.PACKAGING,
  [UnitType.TRAY]: UnitCategory.PACKAGING,
  [UnitType.CARTON]: UnitCategory.PACKAGING,
  [UnitType.BOTTLE]: UnitCategory.PACKAGING,
  [UnitType.CAN]: UnitCategory.PACKAGING,
  [UnitType.JAR]: UnitCategory.PACKAGING,
  [UnitType.TUB]: UnitCategory.PACKAGING,
  [UnitType.SACHET]: UnitCategory.PACKAGING,
  [UnitType.POUCH]: UnitCategory.PACKAGING,
  [UnitType.STRIP]: UnitCategory.PACKAGING,
  [UnitType.BUNCH]: UnitCategory.PACKAGING,
  [UnitType.BUNDLE]: UnitCategory.PACKAGING,
  [UnitType.SET]: UnitCategory.PACKAGING,
};

/**
 * Units that must have integer quantities (no decimals allowed)
 */
export const INTEGER_ONLY_UNITS: UnitType[] = [
  UnitType.PC,
  UnitType.DOZEN,
  UnitType.PAIR,
  UnitType.PACK,
  UnitType.BOX,
  UnitType.BAG,
  UnitType.TRAY,
  UnitType.CARTON,
  UnitType.BOTTLE,
  UnitType.CAN,
  UnitType.JAR,
  UnitType.TUB,
  UnitType.SACHET,
  UnitType.POUCH,
  UnitType.STRIP,
  UnitType.BUNCH,
  UnitType.BUNDLE,
  UnitType.SET,
];
