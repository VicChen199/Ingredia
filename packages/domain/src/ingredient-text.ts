// Parse the full label, not just an ingredient section. Section markers create
// boundaries; nutrition facts and packaging content are never discarded.
// Parenthetical ingredient groups are opened into their own names. Facility
// notes are removed. A "contains" phrase is removed, and a name after it is
// kept only when it is a new ingredient.
const heading = /\bingredients\b\s*:?\s*|\bingredient\s*:\s*/gi;
const sectionBoundary = /\b(?:bottled\s+(?:under|by)|distributed\s+by|manufactured\s+(?:by|for)|nutrition\s+(?:facts?|information)|caffeine\s+content|please\s+recycle|best\s+before|keep\s+out\s+of\s+reach|directions\s*:|warnings?\s*:)/gi;
const containsWord = /\b(?:may\s+)?contains?\b/i;
const facilityNote = /^(?:manufactured|produced|processed|prepared|made)\s+on\b/i;
const notAnIngredient = /\b(?:bioengineered|allergen|advisory|warning|statement|equipment|facility|trace|traces|manufactured|processed|produced|prepared|following)\b|\d\s*%/i;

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

function foldName(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function stripFacilityTail(token: string): string {
  return token
    .replace(/\s+(?:manufactured|produced|processed|prepared|made)\s+on\b[\s\S]*$/i, "")
    .trim()
    .replace(/\.$/, "")
    .trim();
}

function isFacilityNote(token: string): boolean {
  return facilityNote.test(token);
}

// "may contain" is a precaution, not an ingredient declaration. Other
// "contains" phrases can introduce a real name, a repeat, or a note.
function namesAfterContains(clause: string): string[] {
  if (/^may\s+contains?\b/i.test(clause)) return [];
  let rest = clause.replace(/^contains?\b/i, "");
  rest = rest.replace(/^\s*(?:less\s+than\s+)?(?:\d+(?:\.\d+)?\s*%\s*(?:or\s+less\s*)?)?(?:of\s*)?(?:the\s+following\s*)?:?\s*/i, "");
  rest = rest.replace(/^\s*(?:a|an)\s+/i, "");
  return rest
    .split(/\s*,\s*|\s+and\s+|\s*&\s*/i)
    .map((part) => part.replace(/^[:\s]+|[\s.:;]+$/g, "").trim())
    .filter(Boolean);
}

function fitsAsIngredient(name: string): boolean {
  const folded = foldName(name);
  if (folded.length < 2) return false;
  if (notAnIngredient.test(name)) return false;
  return !/^(?:a|an|the|of|and|or|food|ingredient|ingredients|product|products|this|less|than)$/.test(folded);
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
  const opened = tokens
    .map((token) => token.trim().replace(/\.$/, "").trim())
    .filter(Boolean)
    .flatMap(expandGroups)
    .map(stripFacilityTail)
    .filter((token) => token && !isFacilityNote(token));

  const kept: string[] = [];
  const seen = new Set<string>();
  const remember = (name: string) => {
    kept.push(name);
    seen.add(foldName(name));
  };
  for (const token of opened) {
    const at = token.search(containsWord);
    if (at === -1) {
      remember(token);
      continue;
    }
    const before = token.slice(0, at).replace(/[\s,.:;-]+$/g, "").trim();
    if (before && !isFacilityNote(before)) remember(before);
    for (const name of namesAfterContains(token.slice(at))) {
      if (!fitsAsIngredient(name) || seen.has(foldName(name))) continue;
      remember(name);
    }
  }
  return kept;
}
