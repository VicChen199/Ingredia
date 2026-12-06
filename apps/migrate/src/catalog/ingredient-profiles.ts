// Ingredient profiles. Loaded by seed.ts.

export type IngredientProfileRow = {
  ingredientId: string;
  originSummary: "plant" | "synthetic" | "animal" | "mineral" | "mixed";
  manufacturerUse: string;
  summary: string;
};

export const ingredientProfiles: IngredientProfileRow[] = [
  {
    ingredientId: "ing-wheat",
    originSummary: "plant",
    manufacturerUse: "Flour and binder",
    summary: "A grain that contains gluten proteins.",
  },
  {
    ingredientId: "ing-barley",
    originSummary: "plant",
    manufacturerUse: "Malt and grain base",
    summary: "A cereal grain that contains gluten.",
  },
  {
    ingredientId: "ing-rye",
    originSummary: "plant",
    manufacturerUse: "Flour and grain base",
    summary: "A cereal grain that contains gluten.",
  },
  {
    ingredientId: "ing-sucralose",
    originSummary: "synthetic",
    manufacturerUse: "Zero-calorie sweetener",
    summary: "A chlorinated high-intensity artificial sweetener.",
  },
  {
    ingredientId: "ing-aspartame",
    originSummary: "synthetic",
    manufacturerUse: "Low-calorie sweetener",
    summary: "An artificial non-saccharide sweetener used in sugar-free foods and drinks.",
  },
  {
    ingredientId: "ing-agave-syrup",
    originSummary: "plant",
    manufacturerUse: "Liquid sweetener",
    summary: "A high-fructose syrup produced from species of agave plants.",
  },
  {
    ingredientId: "ing-red-40",
    originSummary: "synthetic",
    manufacturerUse: "Synthetic red food dye",
    summary: "A petroleum-derived red azo dye widely used in foods and beverages.",
  },
  {
    ingredientId: "ing-yellow-5",
    originSummary: "synthetic",
    manufacturerUse: "Synthetic yellow food dye",
    summary: "A synthetic lemon-yellow azo dye used in snacks, candies, and drinks.",
  },
  {
    ingredientId: "ing-blue-1",
    originSummary: "synthetic",
    manufacturerUse: "Synthetic blue food dye",
    summary: "A synthetic blue colorant used in beverages, confections, and desserts.",
  },
  {
    ingredientId: "ing-maltodextrin",
    originSummary: "synthetic",
    manufacturerUse: "Bulking agent and thickener",
    summary: "A starch hydrolysate used to add body and hold moisture in frozen meals.",
  },
  {
    ingredientId: "ing-carrageenan",
    originSummary: "plant",
    manufacturerUse: "Thickener and stabilizer",
    summary: "A seaweed extract used to thicken sauces and frozen desserts.",
  },
  {
    ingredientId: "ing-monosodium-glutamate",
    originSummary: "synthetic",
    manufacturerUse: "Flavor enhancer",
    summary: "The sodium salt of glutamic acid, added to savory frozen foods for a meaty taste.",
  },
  {
    ingredientId: "ing-sodium-tripolyphosphate",
    originSummary: "synthetic",
    manufacturerUse: "Moisture retainer",
    summary: "A phosphate used to hold water in frozen meat and seafood.",
  },
  {
    ingredientId: "ing-modified-corn-starch",
    originSummary: "plant",
    manufacturerUse: "Thickener",
    summary: "A treated corn starch that keeps sauces stable through freezing and reheating.",
  },
  {
    ingredientId: "ing-tbhq",
    originSummary: "synthetic",
    manufacturerUse: "Antioxidant preservative",
    summary: "A preservative added to snack oils to slow rancidity.",
  },
  {
    ingredientId: "ing-yeast-extract",
    originSummary: "synthetic",
    manufacturerUse: "Savory flavoring",
    summary: "A yeast-derived flavoring used in seasoned chips and snacks.",
  },
  {
    ingredientId: "ing-citric-acid",
    originSummary: "synthetic",
    manufacturerUse: "Acidulant",
    summary: "An acid used for tartness in snacks and for mineral film in some surface cleaners.",
  },
  {
    ingredientId: "ing-disodium-guanylate",
    originSummary: "synthetic",
    manufacturerUse: "Flavor enhancer",
    summary: "A nucleotide used with glutamate to strengthen savory flavor in snacks.",
  },
  {
    ingredientId: "ing-paprika-oleoresin",
    originSummary: "plant",
    manufacturerUse: "Color and flavor",
    summary: "An oil extract of paprika used to color and flavor savory snacks.",
  },
  {
    ingredientId: "ing-soy-lecithin",
    originSummary: "plant",
    manufacturerUse: "Emulsifier",
    summary: "A soy phospholipid that keeps cocoa butter and sugar mixed in chocolate.",
  },
  {
    ingredientId: "ing-pgpr",
    originSummary: "synthetic",
    manufacturerUse: "Emulsifier",
    summary: "An emulsifier that lowers viscosity in chocolate so it flows in a mold.",
  },
  {
    ingredientId: "ing-hfcs",
    originSummary: "plant",
    manufacturerUse: "Sweetener",
    summary: "A corn sweetener used in candies and other sweet foods.",
  },
  {
    ingredientId: "ing-carmine",
    originSummary: "animal",
    manufacturerUse: "Red color",
    summary: "A red color from cochineal insects, used in candies and lip color.",
  },
  {
    ingredientId: "ing-vanillin",
    originSummary: "synthetic",
    manufacturerUse: "Flavor",
    summary: "The main aroma compound of vanilla, added to chocolate and candy.",
  },
  {
    ingredientId: "ing-glycerin",
    originSummary: "synthetic",
    manufacturerUse: "Humectant",
    summary: "An ingredient that attracts water and helps a cream hold moisture.",
  },
  {
    ingredientId: "ing-tocopherol",
    originSummary: "synthetic",
    manufacturerUse: "Antioxidant",
    summary: "A form of vitamin E used to slow oxidation of oils in creams and lipstick.",
  },
  {
    ingredientId: "ing-niacinamide",
    originSummary: "synthetic",
    manufacturerUse: "Skin-conditioning agent",
    summary: "A form of vitamin B3 used in leave-on skincare.",
  },
  {
    ingredientId: "ing-phenoxyethanol",
    originSummary: "synthetic",
    manufacturerUse: "Preservative",
    summary: "A preservative used to limit microbial growth in water-based creams.",
  },
  {
    ingredientId: "ing-dimethicone",
    originSummary: "synthetic",
    manufacturerUse: "Skin protectant and slip agent",
    summary: "A silicone polymer that makes creams feel smooth and helps them spread.",
  },
  {
    ingredientId: "ing-sodium-carbonate",
    originSummary: "mineral",
    manufacturerUse: "Alkalinity builder",
    summary: "Washing soda, used to raise pH and help lift soil in surface cleaners.",
  },
  {
    ingredientId: "ing-benzalkonium-chloride",
    originSummary: "synthetic",
    manufacturerUse: "Antimicrobial",
    summary: "A quaternary ammonium compound used in some surface cleaners to reduce bacteria.",
  },
  {
    ingredientId: "ing-limonene",
    originSummary: "plant",
    manufacturerUse: "Fragrance",
    summary: "A citrus-peel fragrance used in cleaners and scented cosmetics.",
  },
  {
    ingredientId: "ing-decyl-glucoside",
    originSummary: "plant",
    manufacturerUse: "Surfactant",
    summary: "A sugar-derived surfactant that lifts dirt in gentle cleaners.",
  },
  {
    ingredientId: "ing-beeswax",
    originSummary: "animal",
    manufacturerUse: "Structure former",
    summary: "A wax made by honeybees that firms a lipstick.",
  },
  {
    ingredientId: "ing-castor-oil",
    originSummary: "plant",
    manufacturerUse: "Emollient",
    summary: "An oil from castor seed that gives lipstick shine and helps disperse pigment.",
  },
  {
    ingredientId: "ing-titanium-dioxide",
    originSummary: "mineral",
    manufacturerUse: "White pigment",
    summary: "A mineral pigment that lightens and opacifies lip color.",
  },
  {
    ingredientId: "ing-iron-oxides",
    originSummary: "mineral",
    manufacturerUse: "Color pigment",
    summary: "Mineral pigments that supply red, yellow, and black shades in lip color.",
  },
];
