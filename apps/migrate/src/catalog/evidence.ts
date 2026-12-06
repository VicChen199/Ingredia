// Evidence rows. Loaded by seed.ts.

export type EvidenceRow = {
  id: string;
  ingredientId: string;
  claimType: "safety" | "function" | "controversy";
  summary: string;
  sourceQuote: string;
  sourceUrl: string;
  publisher: string;
  strength: "strong" | "moderate" | "limited";
  publishedOn: Date | null;
};

const fda = "U.S. Food and Drug Administration";
const glutenUrl = "https://www.ecfr.gov/current/title-21/section-101.91";
const glutenQuote = `The term “gluten” means the proteins that naturally occur in a gluten-containing grain and that may cause adverse health effects in persons with celiac disease (e.g., prolamins and glutelins).`;

export const evidence: EvidenceRow[] = [
  {
    id: "ev-wheat-safety",
    ingredientId: "ing-wheat",
    claimType: "safety",
    summary: "Gluten proteins in wheat may cause adverse health effects in people with celiac disease.",
    sourceQuote: glutenQuote,
    sourceUrl: glutenUrl,
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-barley-safety",
    ingredientId: "ing-barley",
    claimType: "safety",
    summary: "Gluten proteins in barley may cause adverse health effects in people with celiac disease.",
    sourceQuote: glutenQuote,
    sourceUrl: glutenUrl,
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-rye-safety",
    ingredientId: "ing-rye",
    claimType: "safety",
    summary: "Gluten proteins in rye may cause adverse health effects in people with celiac disease.",
    sourceQuote: glutenQuote,
    sourceUrl: glutenUrl,
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-sucralose-function",
    ingredientId: "ing-sucralose",
    claimType: "function",
    summary:
      "Sucralose may be used as a sweetener in foods generally, limited to the amount the effect requires.",
    sourceQuote: `The additive may be used as a sweetener in foods generally, in accordance with current good manufacturing practice in an amount not to exceed that reasonably required to accomplish the intended effect.`,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-172.831",
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-aspartame-safety",
    ingredientId: "ing-aspartame",
    claimType: "safety",
    summary:
      "EFSA concluded aspartame and its breakdown products are safe for the general population at an ADI of 40 mg/kg body weight per day, and that this ADI does not apply to people with phenylketonuria.",
    sourceQuote: `EFSA publishes a full risk assessment of aspartame (E 951), concluding that aspartame and its breakdown products are safe for the general population (including infants, children and pregnant women). The Acceptable Daily Intake (ADI) of 40 milligrams per kilogram of body weight per day (mg/kg bw/day) is considered protective for the general population. For patients suffering from the medical condition phenylketonuria, the ADI is not applicable, as they require strict adherence to a diet low in phenylalanine.`,
    sourceUrl: "https://www.efsa.europa.eu/en/topics/topic/aspartame",
    publisher: "European Food Safety Authority",
    strength: "strong",
    publishedOn: new Date("2013-12-10"),
  },
  {
    id: "ev-aspartame-controversy",
    ingredientId: "ing-aspartame",
    claimType: "controversy",
    summary:
      "Some cohort studies reported increases in certain cancers with aspartame. JECFA concluded the association is not convincing and reaffirmed the ADI of 0–40 mg/kg body weight.",
    sourceQuote: `The Committee noted that statistically significant increases were reported for some cancers, such as hepatocellular, breast and haematological (non-Hodgkin lymphoma and multiple myeloma) cancers, in some cohort studies conducted with aspartame or beverages containing aspartame as an intense sweetener. However, a consistent association between aspartame consumption and a specific cancer type was not observed. Overall, the Committee concluded that the evidence of an association between aspartame consumption and cancer in humans is not convincing. The Committee concluded that the data evaluated at the present meeting indicated no reason to change the previously established ADI of 0–40 mg/kg bw for aspartame.`,
    sourceUrl:
      "https://cdn.who.int/media/docs/default-source/food-safety/jecfa/summary-and-conclusions/jecfa96-summary-and-conclusions.pdf",
    publisher: "Joint FAO/WHO Expert Committee on Food Additives",
    strength: "strong",
    publishedOn: new Date("2023-07-14"),
  },
  {
    id: "ev-red-40-safety",
    ingredientId: "ing-red-40",
    claimType: "safety",
    summary:
      "FD&C Red No. 40 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color.",
    sourceQuote: `FD&C Red No. 40 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.340",
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-yellow-5-safety",
    ingredientId: "ing-yellow-5",
    claimType: "safety",
    summary:
      "FD&C Yellow No. 5 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color.",
    sourceQuote: `FD&C Yellow No. 5 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice, except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.705",
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-blue-1-safety",
    ingredientId: "ing-blue-1",
    claimType: "safety",
    summary:
      "FD&C Blue No. 1 may be used to color foods generally, within good manufacturing practice, except where a standard of identity forbids added color.",
    sourceQuote: `FD&C Blue No. 1 may be safely used for coloring foods (including dietary supplements) generally in amounts consistent with good manufacturing practice except that it may not be used to color foods for which standards of identity have been promulgated under section 401 of the act unless added color is authorized by such standards.`,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-74.101",
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
  {
    id: "ev-msg-safety",
    ingredientId: "ing-monosodium-glutamate",
    claimType: "safety",
    summary:
      "FDA names monosodium glutamate among common food ingredients it regards as safe for their intended use.",
    sourceQuote: `However, by way of illustration, the Commissioner regards such common food ingredients as salt, pepper, vinegar, baking powder, and monosodium glutamate as safe for their intended use.`,
    sourceUrl: "https://www.ecfr.gov/current/title-21/section-182.1",
    publisher: fda,
    strength: "strong",
    publishedOn: null,
  },
];
