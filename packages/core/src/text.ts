/** Text measurement and word-aware wrapping shared by layout, client and server renderers. */

export function charWidth(char: string, fontSize: number): number {
  const code = char.codePointAt(0) ?? 0;
  // CJK, fullwidth forms, CJK punctuation → full width; everything else ≈ 0.6em.
  if (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xffef) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x20000 && code <= 0x2fa1f)
  ) {
    return fontSize;
  }
  return fontSize * 0.6;
}

export function measureText(text: string, fontSize: number): number {
  let width = 0;
  for (const char of text) width += charWidth(char, fontSize);
  return width;
}

/** Rough rendered width of a label chip (CJK ≈ 14px, latin ≈ 8px at the default size). */
export function estimateLabelWidth(text: string): number {
  let width = 0;
  for (const char of text) width += char.charCodeAt(0) > 255 ? 14 : 8;
  return width;
}

interface Token {
  text: string;
  width: number;
  breakable: boolean;
}

/** Split into latin words (unbreakable), single CJK chars (breakable) and spaces. */
function tokenize(text: string, fontSize: number): Token[] {
  const tokens: Token[] = [];
  const pattern = /[A-Za-z0-9_@./:+#-]+|\s+|./gu;
  for (const match of text.matchAll(pattern)) {
    const value = match[0];
    tokens.push({ text: value, width: measureText(value, fontSize), breakable: /^\s+$/.test(value) || !/[A-Za-z0-9_@./:+#-]/.test(value) });
  }
  return tokens;
}

/**
 * Word-aware wrap: never splits a latin token unless it alone exceeds maxWidth.
 * CJK wraps per character. Returns at most maxLines lines, last one ellipsized.
 */
export function wrapLabel(text: string, maxWidth: number, fontSize: number, maxLines = 4): string[] {
  // \n, \r\n and the unicode line/paragraph separators all break a line
  const paragraphs = text.split(/\r?\n|\u2028|\u2029/);
  if (paragraphs.length > 1) {
    // explicit line breaks are honoured; each paragraph still wraps by width
    const out: string[] = [];
    for (const paragraph of paragraphs) {
      const remaining = maxLines - out.length;
      if (remaining <= 0) break;
      out.push(...wrapLabel(paragraph, maxWidth, fontSize, remaining));
    }
    if (out.length > maxLines) out.length = maxLines;
    return out;
  }
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const lines: string[] = [];
  let current = "";
  let currentWidth = 0;
  let truncated = false;

  const push = () => {
    if (current.trimEnd()) lines.push(current.trimEnd());
    current = "";
    currentWidth = 0;
  };

  for (const token of tokenize(clean, fontSize)) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    if (/^\s+$/.test(token.text)) {
      if (current && currentWidth + token.width <= maxWidth) {
        current += token.text;
        currentWidth += token.width;
      }
      continue;
    }
    if (currentWidth + token.width <= maxWidth) {
      current += token.text;
      currentWidth += token.width;
      continue;
    }
    if (current) push();
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    if (token.width <= maxWidth) {
      current = token.text;
      currentWidth = token.width;
      continue;
    }
    // Single unbreakable token wider than the box: hard-split it by characters.
    let piece = "";
    let pieceWidth = 0;
    for (const char of token.text) {
      const cw = charWidth(char, fontSize);
      if (pieceWidth + cw > maxWidth && piece) {
        lines.push(piece);
        if (lines.length >= maxLines) {
          truncated = true;
          piece = "";
          break;
        }
        piece = "";
        pieceWidth = 0;
      }
      piece += char;
      pieceWidth += cw;
    }
    current = piece;
    currentWidth = pieceWidth;
  }
  if (current.trimEnd() && lines.length < maxLines) lines.push(current.trimEnd());
  if (truncated && lines.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  }
  return lines;
}

export interface LabelBox {
  w: number;
  h: number;
  lines: string[];
  fontSize: number;
}

export interface LabelOptions {
  fontSize?: number;
  minW?: number;
  maxW?: number;
  minH?: number;
  padX?: number;
  padY?: number;
  maxLines?: number;
}

/** Size a node box to its label: widest wrapped line + padding, clamped. */
export function labelBox(text: string, options: LabelOptions = {}): LabelBox {
  const fontSize = options.fontSize ?? 16;
  const minW = options.minW ?? 120;
  const maxW = options.maxW ?? 260;
  const minH = options.minH ?? 64;
  const padX = options.padX ?? 24;
  const padY = options.padY ?? 20;
  const maxLines = options.maxLines ?? 4;
  const lines = wrapLabel(text, maxW - padX, fontSize, maxLines);
  const widest = Math.max(0, ...lines.map((line) => measureText(line, fontSize)));
  const w = Math.max(minW, Math.min(maxW, Math.ceil(widest + padX)));
  const lineHeight = fontSize * 1.3;
  const h = Math.max(minH, Math.ceil(lines.length * lineHeight + padY));
  return { w, h, lines, fontSize };
}
