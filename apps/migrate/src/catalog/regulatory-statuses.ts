// Regulatory statuses. Loaded by seed.ts.

export type RegulatoryStatusRow = {
  id: string;
  ingredientId: string;
  jurisdiction: string;
  statusText: string;
  authority: string;
  sourceUrl: string;
  sourceQuote: string;
  asOfDate: Date;
};

const asOfDate = new Date("2026-12-05");
const fda = "U.S. Food and Drug Administration";
const euCommission = "European Commission";
const euParliament = "European Parliament and Council of the European Union";
const euAdditivesUrl = "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333";

const grainUsQuote = `The term “gluten-containing grain” means any one of the following grains or their crossbred hybrids (e.g., triticale, which is a cross between wheat and rye): (i) Wheat, including any species belonging to the genus Triticum; (ii) Rye, including any species belonging to the genus Secale; or (iii) Barley, including any species belonging to the genus Hordeum.`;
const grainEuQuote = `Wheat (i.e. all Triticum species, such as durum wheat, spelt, and khorasan wheat), rye and barley have been identified as grains that are scientifically reported to contain gluten. The gluten present in those grains can cause adverse health effects to people intolerant to gluten and therefore its consumption should be avoided by such people.`;
const colorsEuQuote = `List of the food colours referred to in Article 24 for which the labelling of foods shall include additional information. Allura red (E 129). Tartrazine (E 102). ‘name or E number of the colour(s)’: may have an adverse effect on activity and attention in children. With the exception of: (a) foods where the colour(s) has been used for the purposes of health or other marking on meat products or for stamping or decorative colouring on eggshells; and (b) beverages containing more than 1,2 % by volume of alcohol.`;

const grainUs = {
  jurisdiction: "US",
  statusText: "Defined as a gluten-containing grain under the gluten-free labeling rule.",
  authority: fda,
  sourceUrl: "https://www.ecfr.gov/current/title-21/section-101.91",
  sourceQuote: grainUsQuote,
  asOfDate,
};

const grainEu = {
  jurisdiction: "EU",
  statusText:
    "Named as a grain reported to contain gluten. People intolerant to gluten are told to avoid the gluten in these grains.",
  authority: euCommission,
  sourceUrl: "https://eur-lex.europa.eu/eli/reg_impl/2014/828/oj/eng",
  sourceQuote: grainEuQuote,
  asOfDate,
};

export const regulatoryStatuses: RegulatoryStatusRow[] = [
  { id: "reg-wheat-us", ingredientId: "ing-wheat", ...grainUs },
  { id: "reg-barley-us", ingredientId: "ing-barley", ...grainUs },
  { id: "reg-rye-us", ingredientId: "ing-rye", ...grainUs },
  { id: "reg-wheat-eu", ingredientId: "ing-wheat", ...grainEu },
  { id: "reg-barley-eu", ingredientId: "ing-barley", ...grainEu },
  { id: "reg-rye-eu", ingredientId: "ing-rye", ...grainEu },
  {
    id: "reg-sucralose-us",
    ingredientId: "ing-sucralose",
    jurisdiction: "US",
    statusText:
      "Permitted as a sweetener in foods generally under good manufacturing practice, not above the amount needed for the intended effect.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-172.831",
    sourceQuote: `The additive may be used as a sweetener in foods generally, in accordance with current good manufacturing practice in an amount not to exceed that reasonably required to accomplish the intended effect.`,
    asOfDate,
  },
  {
    id: "reg-sucralose-eu",
    ingredientId: "ing-sucralose",
    jurisdiction: "EU",
    statusText: "Authorized sweetener E 955. Use is limited to the foods and conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 955 Sucralose`,
    asOfDate,
  },
  {
    id: "reg-aspartame-us",
    ingredientId: "ing-aspartame",
    jurisdiction: "US",
    statusText:
      "May be safely used as a sweetening agent and flavor enhancer where a standard of identity allows it. A food that contains it must bear the statement PHENYLKETONURICS: CONTAINS PHENYLALANINE.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-172.804",
    sourceQuote: `The food additive aspartame may be safely used in food in accordance with good manufacturing practice as a sweetening agent and a flavor enhancer in foods for which standards of identity established under section 401 of the Federal Food, Drug, and Cosmetic Act do not preclude such use under the following conditions: PHENYLKETONURICS: CONTAINS PHENYLALANINE`,
    asOfDate,
  },
  {
    id: "reg-aspartame-eu",
    ingredientId: "ing-aspartame",
    jurisdiction: "EU",
    statusText: "Authorized sweetener E 951. Use is limited to the foods and conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 951 Aspartame`,
    asOfDate,
  },
  {
    id: "reg-red-40-us",
    ingredientId: "ing-red-40",
    jurisdiction: "US",
    statusText:
      "May be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.340",
    sourceQuote: `FD&C Red No. 40 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`,
    asOfDate,
  },
  {
    id: "reg-red-40-eu",
    ingredientId: "ing-red-40",
    jurisdiction: "EU",
    statusText:
      "Authorized colour E 129 (Allura Red AC). Foods containing it must carry the statement that it may have an adverse effect on activity and attention in children, except the marking and high-alcohol cases in Annex V.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: colorsEuQuote,
    asOfDate,
  },
  {
    id: "reg-yellow-5-us",
    ingredientId: "ing-yellow-5",
    jurisdiction: "US",
    statusText:
      "May be used to color foods generally, and foods for human use that contain it must declare FD&C Yellow No. 5 by that name in the ingredient list.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.705",
    sourceQuote: `FD&C Yellow No. 5 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice, except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards. Foods for human use that contain FD&C Yellow No. 5, including butter, cheese, and ice cream, shall specifically declare the presence of FD&C Yellow No. 5 by listing the color additive as FD&C Yellow No. 5 among the list of ingredients.`,
    asOfDate,
  },
  {
    id: "reg-yellow-5-eu",
    ingredientId: "ing-yellow-5",
    jurisdiction: "EU",
    statusText:
      "Authorized colour E 102 (Tartrazine). Foods containing it must carry the statement that it may have an adverse effect on activity and attention in children, except the marking and high-alcohol cases in Annex V.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: colorsEuQuote,
    asOfDate,
  },
  {
    id: "reg-blue-1-us",
    ingredientId: "ing-blue-1",
    jurisdiction: "US",
    statusText:
      "May be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.101",
    sourceQuote: `FD&C Blue No. 1 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`,
    asOfDate,
  },
  {
    id: "reg-blue-1-eu",
    ingredientId: "ing-blue-1",
    jurisdiction: "EU",
    statusText:
      "Listed in Part B as Brilliant Blue FCF (E 133), for use only under Annex II conditions. Annex V’s warning list names Sunset yellow (E 110), Quinoline yellow (E 104), Carmoisine (E 122), Allura red (E 129), Tartrazine (E 102), and Ponceau 4R (E 124).",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 133 Brilliant Blue FCF. List of the food colours referred to in Article 24 for which the labelling of foods shall include additional information. Sunset yellow (E 110). Quinoline yellow (E 104). Carmoisine (E 122). Allura red (E 129). Tartrazine (E 102). Ponceau 4R (E 124).`,
    asOfDate,
  },
  {
    id: "reg-msg-eu",
    ingredientId: "ing-monosodium-glutamate",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 621 Monosodium glutamate`,
    asOfDate,
  },
  {
    id: "reg-carrageenan-eu",
    ingredientId: "ing-carrageenan",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 407 Carrageenan`,
    asOfDate,
  },
  {
    id: "reg-stpp-eu",
    ingredientId: "ing-sodium-tripolyphosphate",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 451 Triphosphates`,
    asOfDate,
  },
  {
    id: "reg-tbhq-eu",
    ingredientId: "ing-tbhq",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 319 Tertiary-butyl hydroquinone (TBHQ)`,
    asOfDate,
  },
  {
    id: "reg-disodium-guanylate-eu",
    ingredientId: "ing-disodium-guanylate",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 627 Disodium guanylate`,
    asOfDate,
  },
  {
    id: "reg-soy-lecithin-eu",
    ingredientId: "ing-soy-lecithin",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 322 Lecithins`,
    asOfDate,
  },
  {
    id: "reg-pgpr-eu",
    ingredientId: "ing-pgpr",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 476 Polyglycerol polyricinoleate`,
    asOfDate,
  },
  {
    id: "reg-carmine-eu",
    ingredientId: "ing-carmine",
    jurisdiction: "EU",
    statusText: "Authorized for use only in the foods and under the conditions in Annex II, Part E.",
    authority: euParliament,
    sourceUrl: euAdditivesUrl,
    sourceQuote: `Only the substances listed in Part B, as specified by Regulation (EU) No 231/2012, may be used as additives in foods, unless more specifically provided for in Part E. E 120 Carminic acid, Carmine`,
    asOfDate,
  },
  {
    id: "reg-msg-us",
    ingredientId: "ing-monosodium-glutamate",
    jurisdiction: "US",
    statusText: "Regarded as safe for its intended use, given as an example of a common GRAS food ingredient.",
    authority: fda,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-182.1",
    sourceQuote: `However, by way of illustration, the Commissioner regards such common food ingredients as salt, pepper, vinegar, baking powder, and monosodium glutamate as safe for their intended use.`,
    asOfDate,
  },
  {
    id: "reg-limonene-eu",
    ingredientId: "ing-limonene",
    jurisdiction: "EU",
    statusText:
      "In cosmetics, limonene must be named in the ingredient list above 0.001% in leave-on products and 0.01% in rinse-off products, and its peroxide value must be under 20 mmol/L.",
    authority: euParliament,
    sourceUrl: "https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02009R1223-20250501",
    sourceQuote: `The presence of the substance shall be indicated in the list of ingredients referred to in Article 19(1), point (g), when its concentration exceeds: — 0,001 % in leave-on products — 0,01 % in rinse-off products. The peroxide value for each substance shall be less than 20 mmoles/L`,
    asOfDate,
  },
  {
    id: "reg-phenoxyethanol-eu",
    ingredientId: "ing-phenoxyethanol",
    jurisdiction: "EU",
    statusText: "Allowed as a cosmetic preservative at up to 1.0% in the ready-to-use product.",
    authority: euParliament,
    sourceUrl: "https://www.legislation.gov.uk/eur/2009/1223/annex/V",
    sourceQuote: `29 2-Phenoxyethanol Phenoxyethanol 122-99-6 204-589-7 1,0 %`,
    asOfDate,
  },
];
