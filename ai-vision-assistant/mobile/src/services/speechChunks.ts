/** Keep natural sentence boundaries while bounding each local speech request.
 * Whitespace is normalized; join the returned chunks with '' to recover that text.
 */
export function speechChunks(text: string, maxChars = 280): string[] {
  if (!Number.isInteger(maxChars) || maxChars < 32) {
    throw new RangeError('Speech chunks must allow at least 32 characters.');
  }
  const source = text.replace(/\s+/gu, ' ').trim();
  if (!source) return [];
  const chunks: string[] = [];
  let start = 0;
  for (let index = 0; index < source.length; index++) {
    const punctuation = source[index];
    if (!/[.!?؟۔…]/u.test(punctuation)) continue;
    if (punctuation === '.' && !endsSentence(source, index)) continue;
    let end = index + 1;
    while (end < source.length && /[.!?؟۔…"'”’»\)\]]/u.test(source[end])) end++;
    if (source[end] === ' ') end++;
    appendBounded(source.slice(start, end), maxChars, chunks);
    start = end;
    index = end - 1;
  }
  appendBounded(source.slice(start), maxChars, chunks);
  return chunks;
}

function endsSentence(text: string, index: number): boolean {
  // Decimal numbers, dotted initials and common titles should stay in context.
  if (/\p{N}/u.test(text[index - 1] ?? '') && /\p{N}/u.test(text[index + 1] ?? '')) return false;
  if (text[index + 1] && !/[\s."'”’»\)\]]/u.test(text[index + 1])) return false;
  const prefix = text.slice(0, index);
  if (/(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)$/iu.test(prefix)) return false;
  if (/(?:^|\s)(?:[A-Za-z]\.)*[A-Za-z]$/u.test(prefix)) return false;
  return true;
}

function appendBounded(sentence: string, maxChars: number, chunks: string[]): void {
  let rest = sentence;
  while (rest.length > maxChars) {
    let cut = 0;
    // Prefer complete clauses when a sentence is too long for one request.
    for (let index = 0; index < maxChars; index++) {
      if (!/[،,؛;:]/u.test(rest[index])) continue;
      if (/\p{N}/u.test(rest[index - 1] ?? '') && /\p{N}/u.test(rest[index + 1] ?? '')) continue;
      const end = index + 1 + (rest[index + 1] === ' ' ? 1 : 0);
      if (end <= maxChars) cut = end;
    }
    if (!cut) {
      const space = rest.lastIndexOf(' ', maxChars - 1);
      if (space >= 0) cut = space + 1;
    }
    if (!cut) cut = safeWordCut(rest, maxChars);
    const part = rest.slice(0, cut);
    if (part.trim()) chunks.push(part);
    else if (chunks.length) chunks[chunks.length - 1] += part;
    rest = rest.slice(cut);
  }
  if (rest.trim()) chunks.push(rest);
  else if (rest && chunks.length) chunks[chunks.length - 1] += rest;
}

function safeWordCut(text: string, maxChars: number): number {
  let cut = maxChars;
  // Never divide a surrogate pair or detach a normal diacritic from its letter.
  if (/[\uDC00-\uDFFF]/u.test(text[cut])) cut--;
  while (cut > 0 && /\p{M}/u.test(text[cut])) cut--;
  if (cut > 0) return cut;
  // A pathological run of combining marks must still respect the size bound.
  return maxChars;
}
