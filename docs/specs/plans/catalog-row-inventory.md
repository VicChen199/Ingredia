# Every catalog row

`pnpm db:seed` still runs [`apps/migrate/src/seed.ts`](../../../apps/migrate/src/seed.ts) and creates no user. Rows live in `apps/migrate/src/catalog/`. The first five files are the current demo rows, moved unchanged. `evidence.ts` and `regulatory-statuses.ts` are new. `sourceQuote` is the verbatim passage. `asOfDate` on every regulatory row is `2026-12-05`, the day these pages were checked. CFR `publishedOn` is null because the eCFR text is a living compilation.

Agave syrup is in the five catalog files and in no encyclopedia file. FDA’s UNII record names agave syrup and says the record is not a review or approval. The added-sugars page does not name agave. No Commission consultation in the novel-food list states a status for agave syrup. A row would have to invent one.

## PreferenceFlag — 13 rows, moved

- `flag-gluten` — code `gluten`, label Gluten, categoryScope `food`
- `flag-gluten-wheat` — code `gluten:wheat`, label Wheat, categoryScope `food`
- `flag-gluten-barley` — code `gluten:barley`, label Barley, categoryScope `food`
- `flag-gluten-rye` — code `gluten:rye`, label Rye, categoryScope `food`
- `flag-sweeteners` — code `sweeteners`, label Sweeteners, categoryScope `food`
- `flag-sweeteners-sucralose` — code `sweeteners:sucralose`, label Sucralose, categoryScope `food`
- `flag-sweeteners-aspartame` — code `sweeteners:aspartame`, label Aspartame, categoryScope `food`
- `flag-sweeteners-agave-syrup` — code `sweeteners:agave_syrup`, label Agave Syrup, categoryScope `food`
- `flag-artificial-colors` — code `artificial_colors`, label Artificial colors, categoryScope `food`
- `flag-artificial-colors-red-40` — code `artificial_colors:red_40`, label Red 40, categoryScope `food`
- `flag-artificial-colors-yellow-5` — code `artificial_colors:yellow_5`, label Yellow 5, categoryScope `food`
- `flag-artificial-colors-blue-1` — code `artificial_colors:blue_1`, label Blue 1, categoryScope `food`

## Ingredient — 9 rows, moved

- `ing-wheat` — slug `wheat`, displayName Wheat
- `ing-barley` — slug `barley`, displayName Barley
- `ing-rye` — slug `rye`, displayName Rye
- `ing-sucralose` — slug `sucralose`, displayName Sucralose
- `ing-aspartame` — slug `aspartame`, displayName Aspartame
- `ing-agave-syrup` — slug `agave-syrup`, displayName Agave Syrup
- `ing-red-40` — slug `red-40`, displayName Red 40
- `ing-yellow-5` — slug `yellow-5`, displayName Yellow 5
- `ing-blue-1` — slug `blue-1`, displayName Blue 1

## IngredientProfile — 9 rows, moved

- `ing-wheat` — origin `plant`, use Flour and binder, summary A grain that contains gluten proteins.
- `ing-barley` — origin `plant`, use Malt and grain base, summary A cereal grain that contains gluten.
- `ing-rye` — origin `plant`, use Flour and grain base, summary A cereal grain that contains gluten.
- `ing-sucralose` — origin `synthetic`, use Zero-calorie sweetener, summary A chlorinated high-intensity artificial sweetener.
- `ing-aspartame` — origin `synthetic`, use Low-calorie sweetener, summary An artificial non-saccharide sweetener used in sugar-free foods and drinks.
- `ing-agave-syrup` — origin `plant`, use Liquid sweetener, summary A high-fructose syrup produced from species of agave plants.
- `ing-red-40` — origin `synthetic`, use Synthetic red food dye, summary A petroleum-derived red azo dye widely used in foods and beverages.
- `ing-yellow-5` — origin `synthetic`, use Synthetic yellow food dye, summary A synthetic lemon-yellow azo dye used in snacks, candies, and drinks.
- `ing-blue-1` — origin `synthetic`, use Synthetic blue food dye, summary A synthetic blue colorant used in beverages, confections, and desserts.

## IngredientAlias — 21 rows, moved

- `ing-wheat` — Wheat, `common`, normalized `wheat`
- `ing-wheat` — Triticum aestivum, `inci`, normalized `triticum aestivum`
- `ing-barley` — Barley, `common`, normalized `barley`
- `ing-barley` — Barley malt, `common`, normalized `barley malt`
- `ing-rye` — Rye, `common`, normalized `rye`
- `ing-rye` — Rye flour, `common`, normalized `rye flour`
- `ing-sucralose` — Sucralose, `common`, normalized `sucralose`
- `ing-sucralose` — E955, `e_number`, normalized `e955`
- `ing-aspartame` — Aspartame, `common`, normalized `aspartame`
- `ing-aspartame` — E951, `e_number`, normalized `e951`
- `ing-agave-syrup` — Agave syrup, `common`, normalized `agave syrup`
- `ing-agave-syrup` — Agave nectar, `common`, normalized `agave nectar`
- `ing-red-40` — Red 40, `common`, normalized `red 40`
- `ing-red-40` — Allura Red AC, `common`, normalized `allura red ac`
- `ing-red-40` — E129, `e_number`, normalized `e129`
- `ing-yellow-5` — Yellow 5, `common`, normalized `yellow 5`
- `ing-yellow-5` — Tartrazine, `common`, normalized `tartrazine`
- `ing-yellow-5` — E102, `e_number`, normalized `e102`
- `ing-blue-1` — Blue 1, `common`, normalized `blue 1`
- `ing-blue-1` — Brilliant Blue FCF, `common`, normalized `brilliant blue fcf`
- `ing-blue-1` — E133, `e_number`, normalized `e133`

## IngredientFlag — 18 rows, moved

Each row’s `productCategory` is `food`.

- `ing-wheat` — `flag-gluten`, `flag-gluten-wheat`
- `ing-barley` — `flag-gluten`, `flag-gluten-barley`
- `ing-rye` — `flag-gluten`, `flag-gluten-rye`
- `ing-sucralose` — `flag-sweeteners`, `flag-sweeteners-sucralose`
- `ing-aspartame` — `flag-sweeteners`, `flag-sweeteners-aspartame`
- `ing-agave-syrup` — `flag-sweeteners`, `flag-sweeteners-agave-syrup`
- `ing-red-40` — `flag-artificial-colors`, `flag-artificial-colors-red-40`
- `ing-yellow-5` — `flag-artificial-colors`, `flag-artificial-colors-yellow-5`
- `ing-blue-1` — `flag-artificial-colors`, `flag-artificial-colors-blue-1`

## Evidence — 9 new rows

Wheat, barley, and rye share one passage. Id, ingredient, and summary name the grain. claimType `safety`, strength `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-101.91`. Quote: `The term “gluten” means the proteins that naturally occur in a gluten-containing grain and that may cause adverse health effects in persons with celiac disease (e.g., prolamins and glutelins).`

- `ev-wheat-safety` — `ing-wheat`. Summary: Gluten proteins in wheat may cause adverse health effects in people with celiac disease.
- `ev-barley-safety` — `ing-barley`. Summary: Gluten proteins in barley may cause adverse health effects in people with celiac disease.
- `ev-rye-safety` — `ing-rye`. Summary: Gluten proteins in rye may cause adverse health effects in people with celiac disease.

- `ev-sucralose-function` — `ing-sucralose`, claimType `function`, strength `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-172.831`. Summary: Sucralose may be used as a sweetener in foods generally, limited to the amount the effect requires. Quote: `The additive may be used as a sweetener in foods generally, in accordance with current good manufacturing practice in an amount not to exceed that reasonably required to accomplish the intended effect.`

- `ev-aspartame-safety` — `ing-aspartame`, claimType `safety`, strength `strong`, publisher European Food Safety Authority, publishedOn `2013-12-10`, url `https://www.efsa.europa.eu/en/topics/topic/aspartame`. Summary: EFSA concluded aspartame and its breakdown products are safe for the general population at an ADI of 40 mg/kg body weight per day, and that this ADI does not apply to people with phenylketonuria. Quote: `EFSA publishes a full risk assessment of aspartame (E 951), concluding that aspartame and its breakdown products are safe for the general population (including infants, children and pregnant women). The Acceptable Daily Intake (ADI) of 40 milligrams per kilogram of body weight per day (mg/kg bw/day) is considered protective for the general population. For patients suffering from the medical condition phenylketonuria, the ADI is not applicable, as they require strict adherence to a diet low in phenylalanine.`

- `ev-aspartame-controversy` — `ing-aspartame`, claimType `controversy`, strength `strong`, publisher Joint FAO/WHO Expert Committee on Food Additives, publishedOn `2023-07-14`, url `https://cdn.who.int/media/docs/default-source/food-safety/jecfa/summary-and-conclusions/jecfa96-summary-and-conclusions.pdf`. Summary: Some cohort studies reported increases in certain cancers with aspartame. JECFA concluded the association is not convincing and reaffirmed the ADI of 0–40 mg/kg body weight. Quote: `The Committee noted that statistically significant increases were reported for some cancers, such as hepatocellular, breast and haematological (non-Hodgkin lymphoma and multiple myeloma) cancers, in some cohort studies conducted with aspartame or beverages containing aspartame as an intense sweetener. However, a consistent association between aspartame consumption and a specific cancer type was not observed. Overall, the Committee concluded that the evidence of an association between aspartame consumption and cancer in humans is not convincing. The Committee concluded that the data evaluated at the present meeting indicated no reason to change the previously established ADI of 0–40 mg/kg bw for aspartame.`

- `ev-red-40-safety` — `ing-red-40`, claimType `safety`, strength `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-74.340`. Summary: FD&C Red No. 40 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color. Quote: `FD&C Red No. 40 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`

- `ev-yellow-5-safety` — `ing-yellow-5`, claimType `safety`, strength `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-74.705`. Summary: FD&C Yellow No. 5 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color. Quote: `FD&C Yellow No. 5 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice, except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`

- `ev-blue-1-safety` — `ing-blue-1`, claimType `safety`, strength `strong`, publisher U.S. Food and Drug Administration, publishedOn null, url `https://www.ecfr.gov/current/title-21/section-74.101`. Summary: FD&C Blue No. 1 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color. Quote: `FD&C Blue No. 1 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`

## RegulatoryStatus — 16 new rows

Wheat, barley, and rye share both passages. Summary fields below are the `statusText`. Authority for US rows is U.S. Food and Drug Administration. Authority for the grain EU rows is European Commission. Authority for the additive EU rows is European Parliament and Council of the European Union.

US grain rows, url `https://www.ecfr.gov/current/title-21/section-101.91`. statusText: Defined as a gluten-containing grain under the gluten-free labeling rule. Quote: `The term “gluten-containing grain” means any one of the following grains or their crossbred hybrids (e.g., triticale, which is a cross between wheat and rye): (i) Wheat, including any species belonging to the genus Triticum; (ii) Rye, including any species belonging to the genus Secale; or (iii) Barley, including any species belonging to the genus Hordeum.`

- `reg-wheat-us` — `ing-wheat`, jurisdiction `US`
- `reg-barley-us` — `ing-barley`, jurisdiction `US`
- `reg-rye-us` — `ing-rye`, jurisdiction `US`

EU grain rows, url `https://eur-lex.europa.eu/eli/reg_impl/2014/828/oj/eng`. statusText: Named as a grain reported to contain gluten. People intolerant to gluten are told to avoid the gluten in these grains. Quote: `Wheat (i.e. all Triticum species, such as durum wheat, spelt, and khorasan wheat), rye and barley have been identified as grains that are scientifically reported to contain gluten. The gluten present in those grains can cause adverse health effects to people intolerant to gluten and therefore its consumption should be avoided by such people.`

- `reg-wheat-eu` — `ing-wheat`, jurisdiction `EU`
- `reg-barley-eu` — `ing-barley`, jurisdiction `EU`
- `reg-rye-eu` — `ing-rye`, jurisdiction `EU`

- `reg-sucralose-us` — `ing-sucralose`, `US`, authority U.S. Food and Drug Administration, url `https://www.ecfr.gov/current/title-21/section-172.831`. statusText: Permitted as a sweetener in foods generally under good manufacturing practice, not above the amount needed for the intended effect. Quote: `The additive may be used as a sweetener in foods generally, in accordance with current good manufacturing practice in an amount not to exceed that reasonably required to accomplish the intended effect.`

- `reg-sucralose-eu` — `ing-sucralose`, `EU`, url `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333`. statusText: Authorized sweetener E 955. Use is limited to the foods and conditions in Annex II, Part E. Quote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 955 Sucralose`

- `reg-aspartame-us` — `ing-aspartame`, `US`, authority U.S. Food and Drug Administration, url `https://www.ecfr.gov/current/title-21/section-172.804`. statusText: May be safely used as a sweetening agent and flavor enhancer where a standard of identity allows it. A food that contains it must bear the statement PHENYLKETONURICS: CONTAINS PHENYLALANINE. Quote: `The food additive aspartame may be safely used in food in accordance with good manufacturing practice as a sweetening agent and a flavor enhancer in foods for which standards of identity established under section 401 of the Federal Food, Drug, and Cosmetic Act do not preclude such use under the following conditions: PHENYLKETONURICS: CONTAINS PHENYLALANINE`

- `reg-aspartame-eu` — `ing-aspartame`, `EU`, url `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333`. statusText: Authorized sweetener E 951. Use is limited to the foods and conditions in Annex II, Part E. Quote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 951 Aspartame`

Red 40 and Yellow 5 share the EU passage. url `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333`. statusText for Red 40: Authorized colour E 129 (Allura Red AC). Foods containing it must carry the statement that it may have an adverse effect on activity and attention in children, except the marking and high-alcohol cases in Annex V. statusText for Yellow 5: the same, with E 102 (Tartrazine). Quote: `List of the food colours referred to in Article 24 for which the labelling of foods shall include additional information. Allura red (E 129). Tartrazine (E 102). ‘name or E number of the colour(s)’: may have an adverse effect on activity and attention in children. With the exception of: (a) foods where the colour(s) has been used for the purposes of health or other marking on meat products or for stamping or decorative colouring on eggshells; and (b) beverages containing more than 1,2 % by volume of alcohol.`

- `reg-red-40-us` — `ing-red-40`, `US`, authority U.S. Food and Drug Administration, url `https://www.ecfr.gov/current/title-21/section-74.340`. statusText: May be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color. Quote: same sentence as `ev-red-40-safety`.
- `reg-red-40-eu` — `ing-red-40`, `EU`
- `reg-yellow-5-us` — `ing-yellow-5`, `US`, authority U.S. Food and Drug Administration, url `https://www.ecfr.gov/current/title-21/section-74.705`. statusText: May be used to color foods generally, and foods for human use that contain it must declare FD&C Yellow No. 5 by that name in the ingredient list. Quote: `FD&C Yellow No. 5 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice, except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards. Foods for human use that contain FD&C Yellow No. 5, including butter, cheese, and ice cream, shall specifically declare the presence of FD&C Yellow No. 5 by listing the color additive as FD&C Yellow No. 5 among the list of ingredients.`
- `reg-yellow-5-eu` — `ing-yellow-5`, `EU`

- `reg-blue-1-us` — `ing-blue-1`, `US`, authority U.S. Food and Drug Administration, url `https://www.ecfr.gov/current/title-21/section-74.101`. statusText: May be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color. Quote: same sentence as `ev-blue-1-safety`.
- `reg-blue-1-eu` — `ing-blue-1`, `EU`, url `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333`. statusText: Listed in Part B as Brilliant Blue FCF (E 133), for use only under Annex II conditions. Annex V’s warning list names Sunset yellow (E 110), Quinoline yellow (E 104), Carmoisine (E 122), Allura red (E 129), Tartrazine (E 102), and Ponceau 4R (E 124). Quote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 133 Brilliant Blue FCF. List of the food colours referred to in Article 24 for which the labelling of foods shall include additional information. Sunset yellow (E 110). Quinoline yellow (E 104). Carmoisine (E 122). Allura red (E 129). Tartrazine (E 102). Ponceau 4R (E 124).`

## Loader, test, docs

[`apps/migrate/src/seed.ts`](../../../apps/migrate/src/seed.ts) keeps the deprecated-flag cleanup, then upserts flags, ingredients, profiles, aliases, ingredient flags, evidence, and regulatory statuses. Evidence upserts on `id`. Regulatory status upserts on `(ingredientId, jurisdiction)`.

[`tests/integration/seed-catalog.test.ts`](../../../tests/integration/seed-catalog.test.ts) keeps its current flag, ingredient, profile, and alias expectations, and adds the 18 ingredient-flag pairs, 9 evidence ids, and 16 regulatory ids. Agave has no evidence or regulatory row.

Update [`apps/migrate/README.md`](../../../apps/migrate/README.md), the catalog-files sentence in [`docs/specs/phases/cloud-phase.md`](../phases/cloud-phase.md), and the present-tense line in [`docs/specs/encyclopedia/evidence-and-regulatory.md`](../encyclopedia/evidence-and-regulatory.md) that says the seed has no encyclopedia rows. The catalog track stays future: this is the demo nine, and agave still has empty encyclopedia lists.
