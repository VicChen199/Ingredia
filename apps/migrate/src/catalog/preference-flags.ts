// Preference flags. Loaded by seed.ts.

export type PreferenceFlagRow = {
  id: string;
  code: string;
  label: string;
  categoryScope: string | null;
};

export const preferenceFlags: PreferenceFlagRow[] = [
  { id: "flag-gluten", code: "gluten", label: "Gluten", categoryScope: "food" },
  { id: "flag-gluten-wheat", code: "gluten:wheat", label: "Wheat", categoryScope: "food" },
  { id: "flag-gluten-barley", code: "gluten:barley", label: "Barley", categoryScope: "food" },
  { id: "flag-gluten-rye", code: "gluten:rye", label: "Rye", categoryScope: "food" },
  { id: "flag-sweeteners", code: "sweeteners", label: "Sweeteners", categoryScope: "food" },
  {
    id: "flag-sweeteners-sucralose",
    code: "sweeteners:sucralose",
    label: "Sucralose",
    categoryScope: "food",
  },
  {
    id: "flag-sweeteners-aspartame",
    code: "sweeteners:aspartame",
    label: "Aspartame",
    categoryScope: "food",
  },
  {
    id: "flag-sweeteners-agave-syrup",
    code: "sweeteners:agave_syrup",
    label: "Agave Syrup",
    categoryScope: "food",
  },
  {
    id: "flag-artificial-colors",
    code: "artificial_colors",
    label: "Artificial colors",
    categoryScope: "food",
  },
  {
    id: "flag-artificial-colors-red-40",
    code: "artificial_colors:red_40",
    label: "Red 40",
    categoryScope: "food",
  },
  {
    id: "flag-artificial-colors-yellow-5",
    code: "artificial_colors:yellow_5",
    label: "Yellow 5",
    categoryScope: "food",
  },
  {
    id: "flag-artificial-colors-blue-1",
    code: "artificial_colors:blue_1",
    label: "Blue 1",
    categoryScope: "food",
  },
  {
    id: "flag-flavor-enhancers",
    code: "flavor_enhancers",
    label: "Flavor enhancers",
    categoryScope: "food",
  },
  {
    id: "flag-flavor-enhancers-msg",
    code: "flavor_enhancers:msg",
    label: "Monosodium glutamate",
    categoryScope: "food",
  },
  {
    id: "flag-flavor-enhancers-yeast-extract",
    code: "flavor_enhancers:yeast_extract",
    label: "Yeast extract",
    categoryScope: "food",
  },
  {
    id: "flag-flavor-enhancers-disodium-guanylate",
    code: "flavor_enhancers:disodium_guanylate",
    label: "Disodium guanylate",
    categoryScope: "food",
  },
  {
    id: "flag-phosphates",
    code: "phosphates",
    label: "Phosphates",
    categoryScope: "food",
  },
  {
    id: "flag-phosphates-stpp",
    code: "phosphates:sodium_tripolyphosphate",
    label: "Sodium tripolyphosphate",
    categoryScope: "food",
  },
  {
    id: "flag-thickeners",
    code: "thickeners",
    label: "Thickeners",
    categoryScope: "food",
  },
  {
    id: "flag-thickeners-maltodextrin",
    code: "thickeners:maltodextrin",
    label: "Maltodextrin",
    categoryScope: "food",
  },
  {
    id: "flag-thickeners-carrageenan",
    code: "thickeners:carrageenan",
    label: "Carrageenan",
    categoryScope: "food",
  },
  {
    id: "flag-thickeners-modified-corn-starch",
    code: "thickeners:modified_corn_starch",
    label: "Modified corn starch",
    categoryScope: "food",
  },
  {
    id: "flag-preservatives",
    code: "preservatives",
    label: "Preservatives",
    categoryScope: null,
  },
  {
    id: "flag-preservatives-tbhq",
    code: "preservatives:tbhq",
    label: "TBHQ",
    categoryScope: "food",
  },
  {
    id: "flag-preservatives-phenoxyethanol",
    code: "preservatives:phenoxyethanol",
    label: "Phenoxyethanol",
    categoryScope: "beauty",
  },
  {
    id: "flag-sweeteners-hfcs",
    code: "sweeteners:high_fructose_corn_syrup",
    label: "High fructose corn syrup",
    categoryScope: "food",
  },
  {
    id: "flag-animal-derived",
    code: "animal_derived",
    label: "Animal-derived",
    categoryScope: null,
  },
  {
    id: "flag-animal-derived-carmine",
    code: "animal_derived:carmine",
    label: "Carmine",
    categoryScope: null,
  },
  {
    id: "flag-animal-derived-beeswax",
    code: "animal_derived:beeswax",
    label: "Beeswax",
    categoryScope: null,
  },
  {
    id: "flag-allergens",
    code: "allergens",
    label: "Allergens",
    categoryScope: "food",
  },
  {
    id: "flag-allergens-soy",
    code: "allergens:soy",
    label: "Soy",
    categoryScope: "food",
  },
  {
    id: "flag-fragrance-allergen",
    code: "fragrance_allergen",
    label: "Fragrance allergen",
    categoryScope: null,
  },
  {
    id: "flag-fragrance-allergen-limonene",
    code: "fragrance_allergen:limonene",
    label: "Limonene",
    categoryScope: null,
  },
  {
    id: "flag-silicones",
    code: "silicones",
    label: "Silicones",
    categoryScope: "beauty",
  },
  {
    id: "flag-silicones-dimethicone",
    code: "silicones:dimethicone",
    label: "Dimethicone",
    categoryScope: "beauty",
  },
  {
    id: "flag-surfactants",
    code: "surfactants",
    label: "Surfactants",
    categoryScope: "household",
  },
  {
    id: "flag-surfactants-decyl-glucoside",
    code: "surfactants:decyl_glucoside",
    label: "Decyl glucoside",
    categoryScope: "household",
  },
  {
    id: "flag-antimicrobials",
    code: "antimicrobials",
    label: "Antimicrobials",
    categoryScope: "household",
  },
  {
    id: "flag-antimicrobials-bak",
    code: "antimicrobials:benzalkonium_chloride",
    label: "Benzalkonium chloride",
    categoryScope: "household",
  },
];
