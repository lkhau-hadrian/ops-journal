// Which screenshots can go into a session, and how their paths are typed (gh#162). Pure and
// client-safe: the chat's and the terminal's upload routes check with these (shots.ts), and the
// terminal pane checks first, so a refusal shows before anything is sent.

export const SHOT_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
export const MAX_SHOT = 15 << 20, MAX_SHOTS = 8;

/** Why these can't go in (the first reason), or null: images only, 15 MB each at most, 8 at a time. */
export function refuseShots(files: { name: string; type: string; size: number }[]): string | null {
  if (files.length > MAX_SHOTS) return `at most ${MAX_SHOTS} images in one message`;
  for (const f of files) {
    if (!SHOT_TYPES[f.type]) return `${f.name || "that file"} isn't an image (png, jpg, gif or webp)`;
    if (f.size > MAX_SHOT) return `${f.name || "an image"} is over 15 MB`;
  }
  return null;
}

/** Saved paths as a terminal types dropped files: shell specials escaped, a space between and one after. */
export const typedPaths = (paths: string[]) => paths.map((p) => p.replace(/[^\w/.,:@%+=-]/g, "\\$&")).join(" ") + " ";
