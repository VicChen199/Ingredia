// Shared alias key for ingredient names.
// Lowercase, ASCII-folded, punctuation removed, whitespace collapsed.

// Same form as IngredientAlias.normalized.
export function normalize(token: string): string {
  return token
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
