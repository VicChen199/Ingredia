import { describe, expect, it } from "vitest";
import { tokenize } from "../../packages/domain/src/ingredient-text";

describe("ingredient text parsing", () => {
  it("does not let an unmatched opening bracket swallow the ingredient list", () => {
    expect(tokenize("Ingredients: [Water, Glycerin, Citric Acid."))
      .toEqual(["[Water", "Glycerin", "Citric Acid"]);
    expect(tokenize("Water (purified, Glycerin, Parfum"))
      .toEqual(["Water (purified", "Glycerin", "Parfum"]);
  });

  it("splits nested parenthetical groups into their own ingredients", () => {
    expect(tokenize("Water, Fragrance (Parfum, Blend [Limonene, Citral]), Glycerin"))
      .toEqual(["Water", "Fragrance", "Parfum", "Blend", "Limonene", "Citral", "Glycerin"]);
    expect(tokenize("dough conditioners (sodium stearoyl lactylate, DATEM, ascorbic acid), salt"))
      .toEqual(["dough conditioners", "sodium stearoyl lactylate", "DATEM", "ascorbic acid", "salt"]);
    expect(tokenize("Water], Glycerin [plant), Citric Acid"))
      .toEqual(["Water]", "Glycerin [plant)", "Citric Acid"]);
  });

  it("keeps a new name after contains and drops a repeat or a non-ingredient", () => {
    expect(tokenize("wheat flour, salt, Contains: wheat flour, milk"))
      .toEqual(["wheat flour", "salt", "milk"]);
    expect(tokenize("Water, Contains a bioengineered food ingredient. May contain peanuts."))
      .toEqual(["Water"]);
    expect(tokenize("Contains wheat and soy"))
      .toEqual(["wheat", "soy"]);
  });

  it("drops facility notes and keeps the ingredient a contains-less-than note introduces", () => {
    expect(tokenize("salt (manufactured on shared equipment with milk), yeast"))
      .toEqual(["salt", "yeast"]);
    expect(tokenize("Contains 2% or less of: yeast, soybean oil. Manufactured on equipment that also processes soy."))
      .toEqual(["yeast", "soybean oil"]);
    expect(tokenize("wheat flour, contain less than 2% of: spice. Produced on shared equipment."))
      .toEqual(["wheat flour", "spice"]);
    expect(tokenize("soy lecithin manufactured on equipment that also processes peanuts, salt"))
      .toEqual(["soy lecithin", "salt"]);
  });

  it("retains nutrition and bottler text alongside the ingredient list", () => {
    expect(tokenize("Nutrition Facts Serving size 1 can Calories 150. Ingredients: CARBONATED WATER, HIGH FRUCTOSE CORN SYRUP, CARAMEL COLOR, SUGAR, PHOSPHORIC ACID, CAFFEINE, CITRIC ACID, NATURAL FLAVOR. BOTTLED UNDER THE AUTHORITY OF PEPSICO, INC., PURCHASE, NY. CAFFEINE CONTENT: 38mg/12 fl oz."))
      .toEqual(["Nutrition Facts Serving size 1 can Calories 150", "CARBONATED WATER", "HIGH FRUCTOSE CORN SYRUP", "CARAMEL COLOR", "SUGAR", "PHOSPHORIC ACID", "CAFFEINE", "CITRIC ACID", "NATURAL FLAVOR", "BOTTLED UNDER THE AUTHORITY OF PEPSICO", "INC", "PURCHASE", "NY", "CAFFEINE CONTENT: 38mg/12 fl oz"]);
  });

  it("uses headings and packaging text as boundaries without dropping label content", () => {
    expect(tokenize("Daily cream INGREDIENTS Water, Glycerin. Manufactured by Example, Inc."))
      .toEqual(["Daily cream", "Water", "Glycerin", "Manufactured by Example", "Inc"]);
    expect(tokenize("Ingredient:\nWater; Glycerin. Directions: apply daily."))
      .toEqual(["Water", "Glycerin", "Directions: apply daily"]);
  });

  it("accepts the screenshot's mixed nutrition OCR without a heading or balanced bracket", () => {
    const ocr = "Nutrition Fool Serving size Recent per serving Calories 150 Sodium 38mg Total Carbohydrate 41g 10 Total Sugars: 41g Protein Ce Att a significant source of ofer ndriehs +5. [V. & Bully Vilat HORN TYRLP, CARAMEL DOLOR, BUGAR. ACH, NATURAL FLAVOR, BOTTLED UNDER THE AUTHORITY MEPOOL ING, PURCHASE, NY 123ML.";
    const tokens = tokenize(ocr);
    expect(tokens).toHaveLength(7);
    expect(tokens[0]).toContain("Nutrition Fool Serving size");
    expect(tokens).toContain("CARAMEL DOLOR");
    expect(tokens).toContain("NATURAL FLAVOR");
    expect(tokens).toContain("BOTTLED UNDER THE AUTHORITY MEPOOL ING");
    expect(tokenize("Nutrition Facts Serving Size 3 oz. Calories 200 Total Fat 12g, Sodium 650mg"))
      .toEqual(["Nutrition Facts Serving Size 3 oz. Calories 200 Total Fat 12g", "Sodium 650mg"]);
  });

  it("does not invent missing ingredients and preserves plain pasted lists", () => {
    expect(tokenize("Water\nGlycerin; Unfamiliar compound, Citric Acid."))
      .toEqual(["Water", "Glycerin", "Unfamiliar compound", "Citric Acid"]);
    expect(tokenize("Unknown ingredient, Wheat")).toEqual(["Unknown ingredient", "Wheat"]);
    expect(tokenize("Ingredients:" )).toEqual([]);
    expect(tokenize("")).toEqual([]);
  });
});
