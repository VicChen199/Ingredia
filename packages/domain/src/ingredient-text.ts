// Parse the full label, not just an ingredient section. Section markers create
// boundaries; nutrition facts and packaging content are never discarded.
// Parenthetical ingredient groups are opened into their own names, and facility
// or "contains less than" notes are removed from around those names.
const heading = /\bingredients\b\s*:?\s*|\bingredient\s*:\s*/gi;
const sectionBoundary = /\b(?:bottled\s+(?:under|by)|distributed\s+by|manufactured\s+(?:by|for)|nutrition\s+(?:facts?|information)|caffeine\s+content|please\s+recycle|best\s+before|keep\s+out\s+of\s+reach|directions\s*:|warnings?\s*:)/gi;
const containsLessThan = /^contains?\s+less\s+than(?:\s+\d+(?:\.\d+)?\s*%)?(?:\s+of)?(?:\s+the\s+following)?\s*:?\s*/i;
const containsPercentOrLess = /^contains?\s+\d+(?:\.\d+)?\s*%\s+or\s+less(?:\s+of)?(?:\s+the\s+following)?\s*:?\s*/i;
const facilityNote = /^(?:manufactured|produced|processed|prepared|made)\s+on\b/i;

function findClose(text: string, openIndex: number, open: string, close: string): number {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === open) depth += 1;
    else if (text[index] === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

// The name before a group, and each name inside it, are separate ingredients.
function expandGroups(text: string): string[] {
  const parts: string[] = [];
  let buf = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[") {
      const close = char === "(" ? ")" : "]";
      const end = findClose(text, index, char, close);
      if (end === -1) {
        buf += text.slice(index);
        break;
      }
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
      parts.push(...expandGroups(text.slice(index + 1, end)));
      index = end;
    } else if (char === "," || char === ";") {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else buf += char;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function stripSurroundingNotes(token: string): string {
  let value = token.replace(containsLessThan, "").replace(containsPercentOrLess, "");
  value = value.replace(/\s+(?:manufactured|produced|processed|prepared|made)\s+on\b[\s\S]*$/i, "");
  value = value.replace(/\s+contains?\s+less\s+than\b[\s\S]*$/i, "");
  value = value.replace(/\s+contains?\s+\d+(?:\.\d+)?\s*%\s+or\s+less\b[\s\S]*$/i, "");
  return value.trim().replace(/\.$/, "").trim();
}

function isFacilityNote(token: string): boolean {
  return facilityNote.test(token)
    || /^contains?\s+less\s+than\b/i.test(token)
    || /^contains?\s+\d+(?:\.\d+)?\s*%\s+or\s+less\b/i.test(token);
}

export function tokenize(text: string): string[] {
  const body = text.replace(heading, "\n").replace(sectionBoundary, "\n$&");
  const stack: { index: number; close: string }[] = [];
  const paired = new Set<number>();
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "(" || char === "[") stack.push({ index, close: char === "(" ? ")" : "]" });
    else if (stack.length && stack[stack.length - 1].close === char) {
      paired.add(stack.pop()!.index);
      paired.add(index);
    }
  }

  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    // Only matched bracket pairs suppress separators. An OCR typo such as
    // an unmatched '[' must not swallow every subsequent ingredient.
    if (paired.has(index)) depth += char === "(" || char === "[" ? 1 : -1;
    if (depth === 0 && (char === "," || char === ";" || char === "\n")) {
      tokens.push(current);
      current = "";
    } else current += char;
  }
  tokens.push(current);
  return tokens
    .map((token) => token.trim().replace(/\.$/, "").trim())
    .filter(Boolean)
    .flatMap(expandGroups)
    .map(stripSurroundingNotes)
    .filter((token) => token && !isFacilityNote(token));
}
