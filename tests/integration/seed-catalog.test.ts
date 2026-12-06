import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const requireFromDb = createRequire(new URL("../../packages/db/package.json", import.meta.url));
const { PGlite } = requireFromDb("@electric-sql/pglite") as {
  new (dataDir: string): {
    query: <T extends Record<string, unknown>>(sql: string) => Promise<{ rows: T[] }>;
    close: () => Promise<void>;
  };
};

const tsxCli = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

let dataDir: string;

async function queryCatalog(dir: string) {
  const db = new PGlite(dir);
  try {
    const users = await db.query<{ id: string }>(`SELECT id FROM "User" WHERE id = 'demo-user'`);
    const flags = await db.query<{ id: string; code: string }>(
      `SELECT id, code FROM "PreferenceFlag" ORDER BY code`,
    );
    const ingredients = await db.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM "Ingredient" ORDER BY slug`,
    );
    const profiles = await db.query<{ ingredient_id: string }>(
      `SELECT ingredient_id FROM "IngredientProfile"`,
    );
    const aliases = await db.query<{ normalized: string }>(
      `SELECT normalized FROM "IngredientAlias" ORDER BY normalized`,
    );
    const ingredientFlags = await db.query<{
      ingredient_id: string;
      flag_id: string;
      product_category: string | null;
    }>(
      `SELECT ingredient_id, flag_id, product_category FROM "IngredientFlag" ORDER BY ingredient_id, flag_id`,
    );
    const evidence = await db.query<{ id: string; ingredient_id: string }>(
      `SELECT id, ingredient_id FROM "Evidence" ORDER BY id`,
    );
    const regulatory = await db.query<{ id: string; ingredient_id: string; jurisdiction: string }>(
      `SELECT id, ingredient_id, jurisdiction FROM "RegulatoryStatus" ORDER BY id`,
    );
    return {
      users: users.rows,
      flags: flags.rows,
      ingredients: ingredients.rows,
      profiles: profiles.rows,
      aliases: aliases.rows,
      ingredientFlags: ingredientFlags.rows,
      evidence: evidence.rows,
      regulatory: regulatory.rows,
    };
  } finally {
    await db.close();
  }
}

afterAll(async () => {
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe("seed", () => {
  it("deletes the demo-user upsert only and keeps catalog rows", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "seed-catalog-"));
    const env = { ...process.env, PGLITE_DATA_DIR: dataDir };
    delete env.DATABASE_URL;

    await execFileAsync(process.execPath, [tsxCli, "apps/migrate/src/seed.ts"], {
      cwd: repoRoot,
      env,
    });

    const catalog = await queryCatalog(dataDir);

    expect(catalog.flags.map((row) => row.code)).toEqual(expect.arrayContaining([
      "artificial_colors",
      "artificial_colors:blue_1",
      "artificial_colors:red_40",
      "artificial_colors:yellow_5",
      "gluten",
      "gluten:barley",
      "gluten:rye",
      "gluten:wheat",
      "sweeteners",
      "sweeteners:agave_syrup",
      "sweeteners:aspartame",
      "sweeteners:sucralose",
    ]));
    expect(catalog.ingredients.map((row) => row.slug)).toEqual(expect.arrayContaining([
      "agave-syrup",
      "aspartame",
      "barley",
      "blue-1",
      "red-40",
      "rye",
      "sucralose",
      "wheat",
      "yellow-5",
    ]));
    expect(catalog.profiles.map((row) => row.ingredient_id)).toEqual(
      expect.arrayContaining([
        "ing-agave-syrup",
        "ing-aspartame",
        "ing-barley",
        "ing-blue-1",
        "ing-red-40",
        "ing-rye",
        "ing-sucralose",
        "ing-wheat",
        "ing-yellow-5",
      ]),
    );
    expect(catalog.aliases.map((row) => row.normalized)).toEqual(expect.arrayContaining([
      "agave nectar",
      "agave syrup",
      "allura red ac",
      "aspartame",
      "barley",
      "barley malt",
      "blue 1",
      "brilliant blue fcf",
      "e102",
      "e129",
      "e133",
      "e951",
      "e955",
      "red 40",
      "rye",
      "rye flour",
      "sucralose",
      "tartrazine",
      "triticum aestivum",
      "wheat",
      "yellow 5",
    ]));
    expect(catalog.ingredientFlags).toEqual(expect.arrayContaining([
      { ingredient_id: "ing-agave-syrup", flag_id: "flag-sweeteners", product_category: "food" },
      {
        ingredient_id: "ing-agave-syrup",
        flag_id: "flag-sweeteners-agave-syrup",
        product_category: "food",
      },
      { ingredient_id: "ing-aspartame", flag_id: "flag-sweeteners", product_category: "food" },
      {
        ingredient_id: "ing-aspartame",
        flag_id: "flag-sweeteners-aspartame",
        product_category: "food",
      },
      { ingredient_id: "ing-barley", flag_id: "flag-gluten", product_category: "food" },
      { ingredient_id: "ing-barley", flag_id: "flag-gluten-barley", product_category: "food" },
      { ingredient_id: "ing-blue-1", flag_id: "flag-artificial-colors", product_category: "food" },
      {
        ingredient_id: "ing-blue-1",
        flag_id: "flag-artificial-colors-blue-1",
        product_category: "food",
      },
      { ingredient_id: "ing-red-40", flag_id: "flag-artificial-colors", product_category: "food" },
      {
        ingredient_id: "ing-red-40",
        flag_id: "flag-artificial-colors-red-40",
        product_category: "food",
      },
      { ingredient_id: "ing-rye", flag_id: "flag-gluten", product_category: "food" },
      { ingredient_id: "ing-rye", flag_id: "flag-gluten-rye", product_category: "food" },
      { ingredient_id: "ing-sucralose", flag_id: "flag-sweeteners", product_category: "food" },
      {
        ingredient_id: "ing-sucralose",
        flag_id: "flag-sweeteners-sucralose",
        product_category: "food",
      },
      { ingredient_id: "ing-wheat", flag_id: "flag-gluten", product_category: "food" },
      { ingredient_id: "ing-wheat", flag_id: "flag-gluten-wheat", product_category: "food" },
      { ingredient_id: "ing-yellow-5", flag_id: "flag-artificial-colors", product_category: "food" },
      {
        ingredient_id: "ing-yellow-5",
        flag_id: "flag-artificial-colors-yellow-5",
        product_category: "food",
      },
    ]));
    expect(catalog.evidence.map((row) => row.id)).toEqual(expect.arrayContaining([
      "ev-aspartame-controversy",
      "ev-aspartame-safety",
      "ev-barley-safety",
      "ev-blue-1-safety",
      "ev-red-40-safety",
      "ev-rye-safety",
      "ev-sucralose-function",
      "ev-wheat-safety",
      "ev-yellow-5-safety",
    ]));
    expect(catalog.regulatory.map((row) => row.id)).toEqual(expect.arrayContaining([
      "reg-aspartame-eu",
      "reg-aspartame-us",
      "reg-barley-eu",
      "reg-barley-us",
      "reg-blue-1-eu",
      "reg-blue-1-us",
      "reg-red-40-eu",
      "reg-red-40-us",
      "reg-rye-eu",
      "reg-rye-us",
      "reg-sucralose-eu",
      "reg-sucralose-us",
      "reg-wheat-eu",
      "reg-wheat-us",
      "reg-yellow-5-eu",
      "reg-yellow-5-us",
    ]));
    expect(catalog.evidence.filter((row) => row.ingredient_id === "ing-agave-syrup")).toEqual([]);
    expect(catalog.regulatory.filter((row) => row.ingredient_id === "ing-agave-syrup")).toEqual([]);

    expect(catalog.flags.map((row) => row.code)).toEqual(
      expect.arrayContaining([
        "flavor_enhancers",
        "flavor_enhancers:msg",
        "flavor_enhancers:yeast_extract",
        "flavor_enhancers:disodium_guanylate",
        "phosphates",
        "phosphates:sodium_tripolyphosphate",
        "thickeners",
        "thickeners:maltodextrin",
        "thickeners:carrageenan",
        "thickeners:modified_corn_starch",
        "preservatives",
        "preservatives:tbhq",
        "preservatives:phenoxyethanol",
        "sweeteners:high_fructose_corn_syrup",
        "animal_derived",
        "animal_derived:carmine",
        "animal_derived:beeswax",
        "allergens",
        "allergens:soy",
        "fragrance_allergen",
        "fragrance_allergen:limonene",
        "silicones",
        "silicones:dimethicone",
        "surfactants",
        "surfactants:decyl_glucoside",
        "antimicrobials",
        "antimicrobials:benzalkonium_chloride",
      ]),
    );
    expect(catalog.flags.map((row) => row.code)).not.toContain("comedogenic");
    expect(catalog.ingredients.map((row) => row.slug)).toEqual(
      expect.arrayContaining([
        "maltodextrin",
        "carrageenan",
        "monosodium-glutamate",
        "sodium-tripolyphosphate",
        "modified-corn-starch",
        "tbhq",
        "yeast-extract",
        "citric-acid",
        "disodium-guanylate",
        "paprika-oleoresin",
        "soy-lecithin",
        "polyglycerol-polyricinoleate",
        "high-fructose-corn-syrup",
        "carmine",
        "vanillin",
        "glycerin",
        "tocopherol",
        "niacinamide",
        "phenoxyethanol",
        "dimethicone",
        "sodium-carbonate",
        "benzalkonium-chloride",
        "limonene",
        "decyl-glucoside",
        "beeswax",
        "castor-oil",
        "titanium-dioxide",
        "iron-oxides",
      ]),
    );
    expect(catalog.aliases.map((row) => row.normalized)).toEqual(
      expect.arrayContaining([
        "maltodextrin",
        "carrageenan",
        "e407",
        "monosodium glutamate",
        "msg",
        "e621",
        "sodium tripolyphosphate",
        "pentasodium triphosphate",
        "e451",
        "modified corn starch",
        "modified starch",
        "tbhq",
        "tertiary butylhydroquinone",
        "e319",
        "yeast extract",
        "autolyzed yeast extract",
        "citric acid",
        "disodium guanylate",
        "disodium 5 guanylate",
        "e627",
        "paprika oleoresin",
        "paprika extract",
        "soy lecithin",
        "lecithin",
        "e322",
        "polyglycerol polyricinoleate",
        "pgpr",
        "e476",
        "high fructose corn syrup",
        "hfcs",
        "carmine",
        "carminic acid",
        "cochineal",
        "e120",
        "ci 75470",
        "vanillin",
        "glycerin",
        "glycerol",
        "tocopherol",
        "vitamin e",
        "niacinamide",
        "nicotinamide",
        "phenoxyethanol",
        "2 phenoxyethanol",
        "dimethicone",
        "sodium carbonate",
        "washing soda",
        "benzalkonium chloride",
        "alkyl dimethyl benzyl ammonium chloride",
        "limonene",
        "d limonene",
        "decyl glucoside",
        "beeswax",
        "cera alba",
        "castor oil",
        "ricinus communis seed oil",
        "titanium dioxide",
        "ci 77891",
        "iron oxides",
        "ci 77491",
        "ci 77492",
        "ci 77499",
      ]),
    );
    expect(catalog.ingredientFlags).toEqual(
      expect.arrayContaining(
        (
          [
            ["ing-maltodextrin", "flag-thickeners", "food"],
            ["ing-maltodextrin", "flag-thickeners-maltodextrin", "food"],
            ["ing-carrageenan", "flag-thickeners", "food"],
            ["ing-carrageenan", "flag-thickeners-carrageenan", "food"],
            ["ing-monosodium-glutamate", "flag-flavor-enhancers", "food"],
            ["ing-monosodium-glutamate", "flag-flavor-enhancers-msg", "food"],
            ["ing-sodium-tripolyphosphate", "flag-phosphates", "food"],
            ["ing-sodium-tripolyphosphate", "flag-phosphates-stpp", "food"],
            ["ing-modified-corn-starch", "flag-thickeners", "food"],
            ["ing-modified-corn-starch", "flag-thickeners-modified-corn-starch", "food"],
            ["ing-tbhq", "flag-preservatives", "food"],
            ["ing-tbhq", "flag-preservatives-tbhq", "food"],
            ["ing-yeast-extract", "flag-flavor-enhancers", "food"],
            ["ing-yeast-extract", "flag-flavor-enhancers-yeast-extract", "food"],
            ["ing-disodium-guanylate", "flag-flavor-enhancers", "food"],
            ["ing-disodium-guanylate", "flag-flavor-enhancers-disodium-guanylate", "food"],
            ["ing-soy-lecithin", "flag-allergens", "food"],
            ["ing-soy-lecithin", "flag-allergens-soy", "food"],
            ["ing-hfcs", "flag-sweeteners", "food"],
            ["ing-hfcs", "flag-sweeteners-hfcs", "food"],
            ["ing-carmine", "flag-animal-derived", null],
            ["ing-carmine", "flag-animal-derived-carmine", null],
            ["ing-phenoxyethanol", "flag-preservatives", "beauty"],
            ["ing-phenoxyethanol", "flag-preservatives-phenoxyethanol", "beauty"],
            ["ing-dimethicone", "flag-silicones", "beauty"],
            ["ing-dimethicone", "flag-silicones-dimethicone", "beauty"],
            ["ing-benzalkonium-chloride", "flag-antimicrobials", "household"],
            ["ing-benzalkonium-chloride", "flag-antimicrobials-bak", "household"],
            ["ing-limonene", "flag-fragrance-allergen", null],
            ["ing-limonene", "flag-fragrance-allergen-limonene", null],
            ["ing-decyl-glucoside", "flag-surfactants", "household"],
            ["ing-decyl-glucoside", "flag-surfactants-decyl-glucoside", "household"],
            ["ing-beeswax", "flag-animal-derived", null],
            ["ing-beeswax", "flag-animal-derived-beeswax", null],
          ] as const
        ).map(([ingredient_id, flag_id, product_category]) => ({
          ingredient_id,
          flag_id,
          product_category,
        })),
      ),
    );
    expect(catalog.evidence.map((row) => row.id)).toContain("ev-msg-safety");
    expect(catalog.regulatory).toEqual(
      expect.arrayContaining([
        { id: "reg-msg-eu", ingredient_id: "ing-monosodium-glutamate", jurisdiction: "EU" },
        { id: "reg-carrageenan-eu", ingredient_id: "ing-carrageenan", jurisdiction: "EU" },
        { id: "reg-stpp-eu", ingredient_id: "ing-sodium-tripolyphosphate", jurisdiction: "EU" },
        { id: "reg-tbhq-eu", ingredient_id: "ing-tbhq", jurisdiction: "EU" },
        { id: "reg-disodium-guanylate-eu", ingredient_id: "ing-disodium-guanylate", jurisdiction: "EU" },
        { id: "reg-soy-lecithin-eu", ingredient_id: "ing-soy-lecithin", jurisdiction: "EU" },
        { id: "reg-pgpr-eu", ingredient_id: "ing-pgpr", jurisdiction: "EU" },
        { id: "reg-carmine-eu", ingredient_id: "ing-carmine", jurisdiction: "EU" },
        { id: "reg-msg-us", ingredient_id: "ing-monosodium-glutamate", jurisdiction: "US" },
        { id: "reg-limonene-eu", ingredient_id: "ing-limonene", jurisdiction: "EU" },
        { id: "reg-phenoxyethanol-eu", ingredient_id: "ing-phenoxyethanol", jurisdiction: "EU" },
      ]),
    );
    for (const ingredientId of ["ing-citric-acid", "ing-glycerin", "ing-titanium-dioxide"]) {
      expect(catalog.evidence.filter((row) => row.ingredient_id === ingredientId)).toEqual([]);
      expect(catalog.regulatory.filter((row) => row.ingredient_id === ingredientId)).toEqual([]);
    }
    expect(catalog.flags).toHaveLength(39);
    expect(catalog.ingredients).toHaveLength(37);
    expect(catalog.profiles).toHaveLength(37);
    expect(catalog.aliases).toHaveLength(83);
    expect(catalog.ingredientFlags).toHaveLength(52);
    expect(catalog.evidence).toHaveLength(10);
    expect(catalog.regulatory).toHaveLength(27);
    expect(catalog.users, "seed deletes the demo-user upsert only").toEqual([]);
  }, 120000);

  it("removes legacy fragrance and comedogenic ids on re-seed", async () => {
    const legacyDir = await mkdtemp(join(tmpdir(), "seed-legacy-"));
    try {
      const env = { ...process.env, PGLITE_DATA_DIR: legacyDir };
      delete env.DATABASE_URL;

      // First run initializes schema and catalog via seed.
      await execFileAsync(process.execPath, [tsxCli, "apps/migrate/src/seed.ts"], {
        cwd: repoRoot,
        env,
      });

      // Simulate an older DB that still has the removed ids. The new fragrance
      // flag already uses code fragrance_allergen, so drop it before inserting the legacy row.
      const db = new PGlite(legacyDir);
      try {
        await db.query(`INSERT INTO "User" (id, updated_at) VALUES ('u-legacy', NOW())`);
        await db.query(
          `DELETE FROM "IngredientFlag" WHERE flag_id = 'flag-fragrance-allergen'`,
        );
        await db.query(`DELETE FROM "PreferenceFlag" WHERE id = 'flag-fragrance-allergen'`);
        await db.query(
          `INSERT INTO "PreferenceFlag" (id, code, label, category_scope) VALUES
            ('flag-fragrance', 'fragrance_allergen', 'Fragrance allergen', 'beauty'),
            ('flag-comedogenic', 'comedogenic', 'Comedogenic', 'beauty')`,
        );
        await db.query(
          `INSERT INTO "UserPreference" (user_id, flag_id) VALUES ('u-legacy', 'flag-comedogenic')`,
        );
        await db.query(
          `INSERT INTO "Ingredient" (id, slug, display_name) VALUES
            ('ing-fragrance', 'legacy-fragrance', 'Fragrance'),
            ('ing-coconut-oil', 'legacy-coconut-oil', 'Coconut oil')`,
        );
      } finally {
        await db.close();
      }

      // Re-running seed should remove deprecated flags without FK errors.
      await execFileAsync(process.execPath, [tsxCli, "apps/migrate/src/seed.ts"], {
        cwd: repoRoot,
        env,
      });

      const catalog = await queryCatalog(legacyDir);
      const codes = catalog.flags.map((row) => row.code);
      const flagIds = catalog.flags.map((row) => row.id);
      expect(codes).not.toContain("comedogenic");
      expect(codes).toContain("fragrance_allergen");
      expect(flagIds).not.toContain("flag-fragrance");
      expect(flagIds).not.toContain("flag-comedogenic");
      expect(flagIds).toContain("flag-fragrance-allergen");
      expect(catalog.ingredients.map((row) => row.id)).not.toContain("ing-fragrance");
      expect(catalog.ingredients.map((row) => row.id)).not.toContain("ing-coconut-oil");
      expect(codes).toContain("sweeteners");
      expect(codes).toContain("sweeteners:sucralose");
      expect(codes).toContain("sweeteners:aspartame");
      expect(codes).toContain("sweeteners:agave_syrup");
      expect(codes).toContain("artificial_colors");
      expect(codes).toContain("artificial_colors:red_40");
      expect(codes).toContain("artificial_colors:yellow_5");
      expect(codes).toContain("artificial_colors:blue_1");
    } finally {
      await rm(legacyDir, { recursive: true, force: true });
    }
  }, 120000);
});
