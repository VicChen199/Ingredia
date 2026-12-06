# Signature rows for six product categories

The rows already listed in [catalog-row-inventory](catalog-row-inventory.md) stay: 13 flags, 9 ingredients, their aliases, profiles, ingredient flags, 9 evidence rows, and 16 regulatory rows. Agave syrup still has no encyclopedia rows. This plan adds the rows below. `pnpm db:seed` remains the only command. No user rows.

[`apps/migrate/src/seed.ts`](../../../apps/migrate/src/seed.ts) still deletes legacy ids `flag-fragrance`, `flag-comedogenic`, `ing-fragrance`, and `ing-coconut-oil` before upserting. The fragrance flag comes back under a new id, so the legacy id stays deleted. [`tests/integration/seed-catalog.test.ts`](../../../tests/integration/seed-catalog.test.ts) must expect code `fragrance_allergen` to be present and `comedogenic` to stay absent.

`categoryScope` is `food`, `beauty`, `household`, or null (all). `productCategory` on an ingredient flag uses the same words, or null when the ingredient shows up in more than one category. `asOfDate` for new regulatory rows is `2026-12-05`. A new ingredient with no block under Evidence or RegulatoryStatus gets no encyclopedia rows.

## New PreferenceFlag rows

- `flag-flavor-enhancers` — `flavor_enhancers`, Flavor enhancers, `food`
- `flag-flavor-enhancers-msg` — `flavor_enhancers:msg`, Monosodium glutamate, `food`
- `flag-flavor-enhancers-yeast-extract` — `flavor_enhancers:yeast_extract`, Yeast extract, `food`
- `flag-flavor-enhancers-disodium-guanylate` — `flavor_enhancers:disodium_guanylate`, Disodium guanylate, `food`
- `flag-phosphates` — `phosphates`, Phosphates, `food`
- `flag-phosphates-stpp` — `phosphates:sodium_tripolyphosphate`, Sodium tripolyphosphate, `food`
- `flag-thickeners` — `thickeners`, Thickeners, `food`
- `flag-thickeners-maltodextrin` — `thickeners:maltodextrin`, Maltodextrin, `food`
- `flag-thickeners-carrageenan` — `thickeners:carrageenan`, Carrageenan, `food`
- `flag-thickeners-modified-corn-starch` — `thickeners:modified_corn_starch`, Modified corn starch, `food`
- `flag-preservatives` — `preservatives`, Preservatives, null
- `flag-preservatives-tbhq` — `preservatives:tbhq`, TBHQ, `food`
- `flag-preservatives-phenoxyethanol` — `preservatives:phenoxyethanol`, Phenoxyethanol, `beauty`
- `flag-sweeteners-hfcs` — `sweeteners:high_fructose_corn_syrup`, High fructose corn syrup, `food`
- `flag-animal-derived` — `animal_derived`, Animal-derived, null
- `flag-animal-derived-carmine` — `animal_derived:carmine`, Carmine, null
- `flag-animal-derived-beeswax` — `animal_derived:beeswax`, Beeswax, null
- `flag-allergens` — `allergens`, Allergens, `food`
- `flag-allergens-soy` — `allergens:soy`, Soy, `food`
- `flag-fragrance-allergen` — `fragrance_allergen`, Fragrance allergen, null
- `flag-fragrance-allergen-limonene` — `fragrance_allergen:limonene`, Limonene, null
- `flag-silicones` — `silicones`, Silicones, `beauty`
- `flag-silicones-dimethicone` — `silicones:dimethicone`, Dimethicone, `beauty`
- `flag-surfactants` — `surfactants`, Surfactants, `household`
- `flag-surfactants-decyl-glucoside` — `surfactants:decyl_glucoside`, Decyl glucoside, `household`
- `flag-antimicrobials` — `antimicrobials`, Antimicrobials, `household`
- `flag-antimicrobials-bak` — `antimicrobials:benzalkonium_chloride`, Benzalkonium chloride, `household`

## New ingredients, profiles, aliases, and flags

Each ingredient is one profile. Aliases are `name`, `nameType`, `normalized`. Flags are the flag ids, and `productCategory` applies to each of that ingredient's flags.

Frozen meals:

- `ing-maltodextrin` — slug `maltodextrin`, Maltodextrin. Profile: `synthetic`, Bulking agent and thickener, A starch hydrolysate used to add body and hold moisture in frozen meals. Aliases: Maltodextrin `common` `maltodextrin`. Flags: `flag-thickeners`, `flag-thickeners-maltodextrin`, productCategory `food`.
- `ing-carrageenan` — slug `carrageenan`, Carrageenan. Profile: `plant`, Thickener and stabilizer, A seaweed extract used to thicken sauces and frozen desserts. Aliases: Carrageenan `common` `carrageenan`; E407 `e_number` `e407`. Flags: `flag-thickeners`, `flag-thickeners-carrageenan`, `food`.
- `ing-monosodium-glutamate` — slug `monosodium-glutamate`, Monosodium glutamate. Profile: `synthetic`, Flavor enhancer, The sodium salt of glutamic acid, added to savory frozen foods for a meaty taste. Aliases: Monosodium glutamate `common` `monosodium glutamate`; MSG `common` `msg`; E621 `e_number` `e621`. Flags: `flag-flavor-enhancers`, `flag-flavor-enhancers-msg`, `food`.
- `ing-sodium-tripolyphosphate` — slug `sodium-tripolyphosphate`, Sodium tripolyphosphate. Profile: `synthetic`, Moisture retainer, A phosphate used to hold water in frozen meat and seafood. Aliases: Sodium tripolyphosphate `common` `sodium tripolyphosphate`; Pentasodium triphosphate `common` `pentasodium triphosphate`; E451 `e_number` `e451`. Flags: `flag-phosphates`, `flag-phosphates-stpp`, `food`.
- `ing-modified-corn-starch` — slug `modified-corn-starch`, Modified corn starch. Profile: `plant`, Thickener, A treated corn starch that keeps sauces stable through freezing and reheating. Aliases: Modified corn starch `common` `modified corn starch`; Modified starch `common` `modified starch`. Flags: `flag-thickeners`, `flag-thickeners-modified-corn-starch`, `food`.

Chips and savory snacks:

- `ing-tbhq` — slug `tbhq`, TBHQ. Profile: `synthetic`, Antioxidant preservative, A preservative added to snack oils to slow rancidity. Aliases: TBHQ `common` `tbhq`; Tertiary butylhydroquinone `common` `tertiary butylhydroquinone`; E319 `e_number` `e319`. Flags: `flag-preservatives`, `flag-preservatives-tbhq`, `food`.
- `ing-yeast-extract` — slug `yeast-extract`, Yeast extract. Profile: `synthetic`, Savory flavoring, A yeast-derived flavoring used in seasoned chips and snacks. Aliases: Yeast extract `common` `yeast extract`; Autolyzed yeast extract `common` `autolyzed yeast extract`. Flags: `flag-flavor-enhancers`, `flag-flavor-enhancers-yeast-extract`, `food`.
- `ing-citric-acid` — slug `citric-acid`, Citric acid. Profile: `synthetic`, Acidulant, An acid used for tartness in snacks and for mineral film in some surface cleaners. Aliases: Citric acid `common` `citric acid`. Flags: none.
- `ing-disodium-guanylate` — slug `disodium-guanylate`, Disodium guanylate. Profile: `synthetic`, Flavor enhancer, A nucleotide used with glutamate to strengthen savory flavor in snacks. Aliases: Disodium guanylate `common` `disodium guanylate`; Disodium 5-guanylate `common` `disodium 5 guanylate`; E627 `e_number` `e627`. Flags: `flag-flavor-enhancers`, `flag-flavor-enhancers-disodium-guanylate`, `food`.
- `ing-paprika-oleoresin` — slug `paprika-oleoresin`, Paprika oleoresin. Profile: `plant`, Color and flavor, An oil extract of paprika used to color and flavor savory snacks. Aliases: Paprika oleoresin `common` `paprika oleoresin`; Paprika extract `common` `paprika extract`. Flags: none.

Candy and chocolate:

- `ing-soy-lecithin` — slug `soy-lecithin`, Soy lecithin. Profile: `plant`, Emulsifier, A soy phospholipid that keeps cocoa butter and sugar mixed in chocolate. Aliases: Soy lecithin `common` `soy lecithin`; Lecithin `common` `lecithin`; E322 `e_number` `e322`. Flags: `flag-allergens`, `flag-allergens-soy`, `food`.
- `ing-pgpr` — slug `polyglycerol-polyricinoleate`, Polyglycerol polyricinoleate. Profile: `synthetic`, Emulsifier, An emulsifier that lowers viscosity in chocolate so it flows in a mold. Aliases: Polyglycerol polyricinoleate `common` `polyglycerol polyricinoleate`; PGPR `common` `pgpr`; E476 `e_number` `e476`. Flags: none.
- `ing-hfcs` — slug `high-fructose-corn-syrup`, High fructose corn syrup. Profile: `plant`, Sweetener, A corn sweetener used in candies and other sweet foods. Aliases: High fructose corn syrup `common` `high fructose corn syrup`; HFCS `common` `hfcs`. Flags: `flag-sweeteners`, `flag-sweeteners-hfcs`, `food`.
- `ing-carmine` — slug `carmine`, Carmine. Profile: `animal`, Red color, A red color from cochineal insects, used in candies and lip color. Aliases: Carmine `common` `carmine`; Carminic acid `common` `carminic acid`; Cochineal `common` `cochineal`; E120 `e_number` `e120`; CI 75470 `common` `ci 75470`. Flags: `flag-animal-derived`, `flag-animal-derived-carmine`, productCategory null.
- `ing-vanillin` — slug `vanillin`, Vanillin. Profile: `synthetic`, Flavor, The main aroma compound of vanilla, added to chocolate and candy. Aliases: Vanillin `common` `vanillin`. Flags: none.

Skincare:

- `ing-glycerin` — slug `glycerin`, Glycerin. Profile: `synthetic`, Humectant, An ingredient that attracts water and helps a cream hold moisture. Aliases: Glycerin `common` `glycerin`; Glycerol `common` `glycerol`. Flags: none.
- `ing-tocopherol` — slug `tocopherol`, Tocopherol. Profile: `synthetic`, Antioxidant, A form of vitamin E used to slow oxidation of oils in creams and lipstick. Aliases: Tocopherol `common` `tocopherol`; Vitamin E `common` `vitamin e`. Flags: none.
- `ing-niacinamide` — slug `niacinamide`, Niacinamide. Profile: `synthetic`, Skin-conditioning agent, A form of vitamin B3 used in leave-on skincare. Aliases: Niacinamide `common` `niacinamide`; Nicotinamide `common` `nicotinamide`. Flags: none.
- `ing-phenoxyethanol` — slug `phenoxyethanol`, Phenoxyethanol. Profile: `synthetic`, Preservative, A preservative used to limit microbial growth in water-based creams. Aliases: Phenoxyethanol `common` `phenoxyethanol`; 2-Phenoxyethanol `common` `2 phenoxyethanol`. Flags: `flag-preservatives`, `flag-preservatives-phenoxyethanol`, `beauty`.
- `ing-dimethicone` — slug `dimethicone`, Dimethicone. Profile: `synthetic`, Skin protectant and slip agent, A silicone polymer that makes creams feel smooth and helps them spread. Aliases: Dimethicone `common` `dimethicone`. Flags: `flag-silicones`, `flag-silicones-dimethicone`, `beauty`.

Everyday surface cleaners:

- `ing-sodium-carbonate` — slug `sodium-carbonate`, Sodium carbonate. Profile: `mineral`, Alkalinity builder, Washing soda, used to raise pH and help lift soil in surface cleaners. Aliases: Sodium carbonate `common` `sodium carbonate`; Washing soda `common` `washing soda`. Flags: none.
- `ing-benzalkonium-chloride` — slug `benzalkonium-chloride`, Benzalkonium chloride. Profile: `synthetic`, Antimicrobial, A quaternary ammonium compound used in some surface cleaners to reduce bacteria. Aliases: Benzalkonium chloride `common` `benzalkonium chloride`; Alkyl dimethyl benzyl ammonium chloride `common` `alkyl dimethyl benzyl ammonium chloride`. Flags: `flag-antimicrobials`, `flag-antimicrobials-bak`, `household`.
- `ing-limonene` — slug `limonene`, Limonene. Profile: `plant`, Fragrance, A citrus-peel fragrance used in cleaners and scented cosmetics. Aliases: Limonene `common` `limonene`; D-Limonene `common` `d limonene`. Flags: `flag-fragrance-allergen`, `flag-fragrance-allergen-limonene`, productCategory null.
- `ing-decyl-glucoside` — slug `decyl-glucoside`, Decyl glucoside. Profile: `plant`, Surfactant, A sugar-derived surfactant that lifts dirt in gentle cleaners. Aliases: Decyl glucoside `common` `decyl glucoside`. Flags: `flag-surfactants`, `flag-surfactants-decyl-glucoside`, `household`.

Lipstick:

- `ing-beeswax` — slug `beeswax`, Beeswax. Profile: `animal`, Structure former, A wax made by honeybees that firms a lipstick. Aliases: Beeswax `common` `beeswax`; Cera alba `inci` `cera alba`. Flags: `flag-animal-derived`, `flag-animal-derived-beeswax`, productCategory null.
- `ing-castor-oil` — slug `castor-oil`, Castor oil. Profile: `plant`, Emollient, An oil from castor seed that gives lipstick shine and helps disperse pigment. Aliases: Castor oil `common` `castor oil`; Ricinus communis seed oil `inci` `ricinus communis seed oil`. Flags: none.
- `ing-titanium-dioxide` — slug `titanium-dioxide`, Titanium dioxide. Profile: `mineral`, White pigment, A mineral pigment that lightens and opacifies lip color. Aliases: Titanium dioxide `common` `titanium dioxide`; CI 77891 `common` `ci 77891`. Flags: none.
- `ing-iron-oxides` — slug `iron-oxides`, Iron oxides. Profile: `mineral`, Color pigment, Mineral pigments that supply red, yellow, and black shades in lip color. Aliases: Iron oxides `common` `iron oxides`; CI 77491 `common` `ci 77491`; CI 77492 `common` `ci 77492`; CI 77499 `common` `ci 77499`. Flags: none.

Citric acid is the fifth cleaner ingredient, shared with chips. Carmine is the fifth lipstick ingredient, shared with candy. That is 28 new ingredients, five names on a label for each category.

## New encyclopedia rows

Quotes below are the verbatim passages. EU food rows share one regulation url, `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333`, authority European Parliament and Council of the European Union, and this quote ending in that additive's Part B line: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E.` plus the E-number line. statusText for each: Authorized for use only in the foods and under the conditions in Annex II, Part E.

- `reg-msg-eu` — `ing-monosodium-glutamate`, `EU`. E-number line: `E 621 Monosodium glutamate`.
- `reg-carrageenan-eu` — `ing-carrageenan`, `EU`. E-number line: `E 407 Carrageenan`.
- `reg-stpp-eu` — `ing-sodium-tripolyphosphate`, `EU`. E-number line: `E 451 Triphosphates`.
- `reg-tbhq-eu` — `ing-tbhq`, `EU`. E-number line: `E 319 Tertiary-butyl hydroquinone (TBHQ)`.
- `reg-disodium-guanylate-eu` — `ing-disodium-guanylate`, `EU`. E-number line: `E 627 Disodium guanylate`.
- `reg-soy-lecithin-eu` — `ing-soy-lecithin`, `EU`. E-number line: `E 322 Lecithins`.
- `reg-pgpr-eu` — `ing-pgpr`, `EU`. E-number line: `E 476 Polyglycerol polyricinoleate`.
- `reg-carmine-eu` — `ing-carmine`, `EU`. E-number line: `E 120 Carminic acid, Carmine`.

- `ev-msg-safety` — `ing-monosodium-glutamate`, `safety`, `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-182.1`. Summary: FDA names monosodium glutamate among common food ingredients it regards as safe for their intended use. Quote: `However, by way of illustration, the Commissioner regards such common food ingredients as salt, pepper, vinegar, baking powder, and monosodium glutamate as safe for their intended use.`
- `reg-msg-us` — `ing-monosodium-glutamate`, `US`, authority U.S. Food and Drug Administration, same url and quote. statusText: Regarded as safe for its intended use, given as an example of a common GRAS food ingredient.

- `reg-limonene-eu` — `ing-limonene`, `EU`, authority European Parliament and Council of the European Union, url `https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02009R1223-20250501`. statusText: In cosmetics, limonene must be named in the ingredient list above 0.001% in leave-on products and 0.01% in rinse-off products, and its peroxide value must be under 20 mmol/L. Quote: `The presence of the substance shall be indicated in the list of ingredients referred to in Article 19(1), point (g), when its concentration exceeds: — 0,001 % in leave-on products — 0,01 % in rinse-off products. The peroxide value for each substance shall be less than 20 mmoles/L`
- `reg-phenoxyethanol-eu` — `ing-phenoxyethanol`, `EU`, same authority, url `https://www.legislation.gov.uk/eur/2009/1223/annex/V`. statusText: Allowed as a cosmetic preservative at up to 1.0% in the ready-to-use product. Quote: `29 2-Phenoxyethanol Phenoxyethanol 122-99-6 204-589-7 1,0 %`

No other new ingredient gets an evidence or regulatory row. That includes citric acid, yeast extract, high fructose corn syrup, glycerin, tocopherol, niacinamide, dimethicone, the cleaner builders, and the lipstick oils and pigments.

## Loader and docs

Same upsert order as [catalog-row-inventory](catalog-row-inventory.md). New files are still the seven modules under `apps/migrate/src/catalog/`. The seed test asserts the new slugs, the new flag codes, limonene's EU row, MSG's US and EU rows, and that citric acid, glycerin, and titanium dioxide have empty encyclopedia lists.

Update [`apps/migrate/README.md`](../../../apps/migrate/README.md) and the catalog sentence in [`docs/specs/phases/cloud-phase.md`](../phases/cloud-phase.md) so the seeded set includes these six categories. The catalog track stays future.
