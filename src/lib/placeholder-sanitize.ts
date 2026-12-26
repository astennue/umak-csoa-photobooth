// ── Placeholders sanitization (server-side, shared) ──────────────────────────
// Placeholders are stored as a JSON string. Each entry must be an object with:
//   x, y        : number, clamped to 0-100 (percentage of the strip canvas)
//   width/height: number, clamped to 1-100 (min size 1%)
//   borderRadius: number, clamped to 0-100 (optional — defaults to 0)
//   type        : 'photo' | 'qr' | undefined only
// NOTE: square-aspect validation is intentionally NOT done here — the server does not
// know the strip canvas aspect ratio, so pixel-square enforcement lives in the editor.

export type PlaceholderSanitizeResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function sanitizePlaceholdersJson(input: unknown): PlaceholderSanitizeResult {
  // Absent / null → store as null (no placeholders)
  if (input === undefined || input === null) {
    return { ok: true, value: null };
  }

  let list: unknown = input;

  // Accept a JSON string (e.g. duplicated templates pass the stored string through)
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (trimmed === '') return { ok: true, value: null };
    try {
      list = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'Invalid placeholders: malformed JSON.' };
    }
  }

  if (!Array.isArray(list)) {
    return { ok: false, error: 'Invalid placeholders: expected a JSON array of placeholder objects.' };
  }

  const cleaned: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    borderRadius: number;
    type?: 'photo' | 'qr';
  }> = [];

  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: `Invalid placeholders: item ${i} must be an object.` };
    }
    const p = raw as Record<string, unknown>;

    // Required numeric fields
    for (const field of ['x', 'y', 'width', 'height'] as const) {
      if (typeof p[field] !== 'number' || !Number.isFinite(p[field] as number)) {
        return { ok: false, error: `Invalid placeholders: item ${i} must have a numeric "${field}".` };
      }
    }

    // Optional type — only 'photo' | 'qr' | undefined are allowed
    let type: 'photo' | 'qr' | undefined;
    if (p.type !== undefined) {
      if (p.type !== 'photo' && p.type !== 'qr') {
        return { ok: false, error: `Invalid placeholders: item ${i} has an invalid "type" (must be "photo" or "qr").` };
      }
      type = p.type;
    }

    // Optional borderRadius (legacy entries may omit it)
    let borderRadius = 0;
    if (p.borderRadius !== undefined) {
      if (typeof p.borderRadius !== 'number' || !Number.isFinite(p.borderRadius)) {
        return { ok: false, error: `Invalid placeholders: item ${i} must have a numeric "borderRadius".` };
      }
      borderRadius = clampNum(p.borderRadius, 0, 100);
    }

    const item: {
      x: number;
      y: number;
      width: number;
      height: number;
      borderRadius: number;
      type?: 'photo' | 'qr';
    } = {
      x: clampNum(p.x as number, 0, 100),
      y: clampNum(p.y as number, 0, 100),
      width: clampNum(p.width as number, 1, 100),
      height: clampNum(p.height as number, 1, 100),
      borderRadius,
    };
    if (type !== undefined) item.type = type;
    cleaned.push(item);
  }

  return { ok: true, value: JSON.stringify(cleaned) };
}
