// Seed script: demo catalog plus signature rows for six product categories.
// Safe to re-run. Run via: pnpm db:seed. Creates no user.

import { prisma } from "@project/db";
import { evidence } from "./catalog/evidence";
import { ingredientAliases } from "./catalog/ingredient-aliases";
import { ingredientFlags } from "./catalog/ingredient-flags";
import { ingredientProfiles } from "./catalog/ingredient-profiles";
import { ingredients } from "./catalog/ingredients";
import { preferenceFlags } from "./catalog/preference-flags";
import { regulatoryStatuses } from "./catalog/regulatory-statuses";

const deprecatedFlagIds = ["flag-fragrance", "flag-comedogenic"] as const;
const deprecatedIngredientIds = ["ing-fragrance", "ing-coconut-oil"] as const;

async function main() {
  // Remove deprecated flags and dependent rows in FK-safe order.
  await prisma.userPreference.deleteMany({
    where: { flagId: { in: [...deprecatedFlagIds] } },
  });
  await prisma.ingredientFlag.deleteMany({
    where: { flagId: { in: [...deprecatedFlagIds] } },
  });
  await prisma.preferenceFlag.deleteMany({
    where: { id: { in: [...deprecatedFlagIds] } },
  });
  await prisma.captureItem.updateMany({
    where: { ingredientId: { in: [...deprecatedIngredientIds] } },
    data: { ingredientId: null },
  });
  await prisma.ingredient.deleteMany({
    where: { id: { in: [...deprecatedIngredientIds] } },
  });

  for (const flag of preferenceFlags) {
    await prisma.preferenceFlag.upsert({
      where: { id: flag.id },
      update: { code: flag.code, label: flag.label, categoryScope: flag.categoryScope },
      create: flag,
    });
  }

  for (const ingredient of ingredients) {
    await prisma.ingredient.upsert({
      where: { id: ingredient.id },
      update: { slug: ingredient.slug, displayName: ingredient.displayName },
      create: ingredient,
    });
  }

  for (const profile of ingredientProfiles) {
    const { ingredientId, ...fields } = profile;
    await prisma.ingredientProfile.upsert({
      where: { ingredientId },
      update: fields,
      create: profile,
    });
  }

  for (const alias of ingredientAliases) {
    const { ingredientId, normalized, nameType, name } = alias;
    await prisma.ingredientAlias.upsert({
      where: {
        ingredientId_normalized_nameType: { ingredientId, normalized, nameType },
      },
      update: { name },
      create: alias,
    });
  }

  for (const link of ingredientFlags) {
    const { ingredientId, flagId, productCategory } = link;
    await prisma.ingredientFlag.upsert({
      where: { ingredientId_flagId: { ingredientId, flagId } },
      update: { productCategory },
      create: link,
    });
  }

  for (const row of evidence) {
    const { id, ...fields } = row;
    await prisma.evidence.upsert({
      where: { id },
      update: fields,
      create: row,
    });
  }

  for (const row of regulatoryStatuses) {
    const { ingredientId, jurisdiction, ...fields } = row;
    await prisma.regulatoryStatus.upsert({
      where: { ingredientId_jurisdiction: { ingredientId, jurisdiction } },
      update: fields,
      create: row,
    });
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
