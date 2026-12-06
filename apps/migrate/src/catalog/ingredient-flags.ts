// Ingredient-to-flag links. Loaded by seed.ts.

export type IngredientFlagRow = {
  ingredientId: string;
  flagId: string;
  productCategory: string | null;
};

export const ingredientFlags: IngredientFlagRow[] = [
  { ingredientId: "ing-wheat", flagId: "flag-gluten", productCategory: "food" },
  { ingredientId: "ing-wheat", flagId: "flag-gluten-wheat", productCategory: "food" },
  { ingredientId: "ing-barley", flagId: "flag-gluten", productCategory: "food" },
  { ingredientId: "ing-barley", flagId: "flag-gluten-barley", productCategory: "food" },
  { ingredientId: "ing-rye", flagId: "flag-gluten", productCategory: "food" },
  { ingredientId: "ing-rye", flagId: "flag-gluten-rye", productCategory: "food" },
  { ingredientId: "ing-sucralose", flagId: "flag-sweeteners", productCategory: "food" },
  { ingredientId: "ing-sucralose", flagId: "flag-sweeteners-sucralose", productCategory: "food" },
  { ingredientId: "ing-aspartame", flagId: "flag-sweeteners", productCategory: "food" },
  { ingredientId: "ing-aspartame", flagId: "flag-sweeteners-aspartame", productCategory: "food" },
  { ingredientId: "ing-agave-syrup", flagId: "flag-sweeteners", productCategory: "food" },
  { ingredientId: "ing-agave-syrup", flagId: "flag-sweeteners-agave-syrup", productCategory: "food" },
  { ingredientId: "ing-red-40", flagId: "flag-artificial-colors", productCategory: "food" },
  { ingredientId: "ing-red-40", flagId: "flag-artificial-colors-red-40", productCategory: "food" },
  { ingredientId: "ing-yellow-5", flagId: "flag-artificial-colors", productCategory: "food" },
  { ingredientId: "ing-yellow-5", flagId: "flag-artificial-colors-yellow-5", productCategory: "food" },
  { ingredientId: "ing-blue-1", flagId: "flag-artificial-colors", productCategory: "food" },
  { ingredientId: "ing-blue-1", flagId: "flag-artificial-colors-blue-1", productCategory: "food" },
  {
    ingredientId: "ing-maltodextrin",
    flagId: "flag-thickeners",
    productCategory: "food",
  },
  {
    ingredientId: "ing-maltodextrin",
    flagId: "flag-thickeners-maltodextrin",
    productCategory: "food",
  },
  {
    ingredientId: "ing-carrageenan",
    flagId: "flag-thickeners",
    productCategory: "food",
  },
  {
    ingredientId: "ing-carrageenan",
    flagId: "flag-thickeners-carrageenan",
    productCategory: "food",
  },
  {
    ingredientId: "ing-monosodium-glutamate",
    flagId: "flag-flavor-enhancers",
    productCategory: "food",
  },
  {
    ingredientId: "ing-monosodium-glutamate",
    flagId: "flag-flavor-enhancers-msg",
    productCategory: "food",
  },
  {
    ingredientId: "ing-sodium-tripolyphosphate",
    flagId: "flag-phosphates",
    productCategory: "food",
  },
  {
    ingredientId: "ing-sodium-tripolyphosphate",
    flagId: "flag-phosphates-stpp",
    productCategory: "food",
  },
  {
    ingredientId: "ing-modified-corn-starch",
    flagId: "flag-thickeners",
    productCategory: "food",
  },
  {
    ingredientId: "ing-modified-corn-starch",
    flagId: "flag-thickeners-modified-corn-starch",
    productCategory: "food",
  },
  {
    ingredientId: "ing-tbhq",
    flagId: "flag-preservatives",
    productCategory: "food",
  },
  {
    ingredientId: "ing-tbhq",
    flagId: "flag-preservatives-tbhq",
    productCategory: "food",
  },
  {
    ingredientId: "ing-yeast-extract",
    flagId: "flag-flavor-enhancers",
    productCategory: "food",
  },
  {
    ingredientId: "ing-yeast-extract",
    flagId: "flag-flavor-enhancers-yeast-extract",
    productCategory: "food",
  },
  {
    ingredientId: "ing-disodium-guanylate",
    flagId: "flag-flavor-enhancers",
    productCategory: "food",
  },
  {
    ingredientId: "ing-disodium-guanylate",
    flagId: "flag-flavor-enhancers-disodium-guanylate",
    productCategory: "food",
  },
  {
    ingredientId: "ing-soy-lecithin",
    flagId: "flag-allergens",
    productCategory: "food",
  },
  {
    ingredientId: "ing-soy-lecithin",
    flagId: "flag-allergens-soy",
    productCategory: "food",
  },
  {
    ingredientId: "ing-hfcs",
    flagId: "flag-sweeteners",
    productCategory: "food",
  },
  {
    ingredientId: "ing-hfcs",
    flagId: "flag-sweeteners-hfcs",
    productCategory: "food",
  },
  {
    ingredientId: "ing-carmine",
    flagId: "flag-animal-derived",
    productCategory: null,
  },
  {
    ingredientId: "ing-carmine",
    flagId: "flag-animal-derived-carmine",
    productCategory: null,
  },
  {
    ingredientId: "ing-phenoxyethanol",
    flagId: "flag-preservatives",
    productCategory: "beauty",
  },
  {
    ingredientId: "ing-phenoxyethanol",
    flagId: "flag-preservatives-phenoxyethanol",
    productCategory: "beauty",
  },
  {
    ingredientId: "ing-dimethicone",
    flagId: "flag-silicones",
    productCategory: "beauty",
  },
  {
    ingredientId: "ing-dimethicone",
    flagId: "flag-silicones-dimethicone",
    productCategory: "beauty",
  },
  {
    ingredientId: "ing-benzalkonium-chloride",
    flagId: "flag-antimicrobials",
    productCategory: "household",
  },
  {
    ingredientId: "ing-benzalkonium-chloride",
    flagId: "flag-antimicrobials-bak",
    productCategory: "household",
  },
  {
    ingredientId: "ing-limonene",
    flagId: "flag-fragrance-allergen",
    productCategory: null,
  },
  {
    ingredientId: "ing-limonene",
    flagId: "flag-fragrance-allergen-limonene",
    productCategory: null,
  },
  {
    ingredientId: "ing-decyl-glucoside",
    flagId: "flag-surfactants",
    productCategory: "household",
  },
  {
    ingredientId: "ing-decyl-glucoside",
    flagId: "flag-surfactants-decyl-glucoside",
    productCategory: "household",
  },
  {
    ingredientId: "ing-beeswax",
    flagId: "flag-animal-derived",
    productCategory: null,
  },
  {
    ingredientId: "ing-beeswax",
    flagId: "flag-animal-derived-beeswax",
    productCategory: null,
  },
];
