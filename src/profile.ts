import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** A flat key/value object. Values are usually strings; numbers and booleans are tolerated. */
export type Profile = Record<string, string | number | boolean>;

export const MAX_KEY_LENGTH = 100;
export const MAX_VALUE_LENGTH = 5000;

/** Values in profile.example.json; doctor warns if the real profile still contains them. */
export const EXAMPLE_MARKERS = ["Jane Example", "jane.example@example.com"];

export class ProfileError extends Error {
  override name = "ProfileError";
}

const FALLBACK_EXAMPLE: Profile = {
  full_name: "Jane Example",
  email: "jane.example@example.com",
  notes: "Free-form context for the assistant.",
};

/** Reads profile.example.json shipped with the package (works from src/ and from dist/). */
export async function readExampleProfile(): Promise<string> {
  const path = fileURLToPath(new URL("../profile.example.json", import.meta.url));
  if (existsSync(path)) return readFile(path, "utf8");
  return `${JSON.stringify(FALLBACK_EXAMPLE, null, 2)}\n`;
}

export function parseProfile(text: string, path = "profile.json"): Profile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ProfileError(`${path} is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new ProfileError(`${path} must be a JSON object of "field": "value" pairs.`);
  }
  const bad = Object.entries(data).filter(
    ([, v]) => !["string", "number", "boolean"].includes(typeof v),
  );
  if (bad.length > 0) {
    throw new ProfileError(
      `${path} must be flat (no nested objects or lists). Fix these keys: ${bad.map(([k]) => k).join(", ")}`,
    );
  }
  return data as Profile;
}

export async function readProfile(path: string): Promise<Profile> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProfileError(
        `No profile found at ${path}. Run \`npx gforms-mcp init-profile\` and fill in your details, or ask me to save fields one by one.`,
      );
    }
    throw err;
  }
  return parseProfile(text, path);
}

export async function readProfileOrEmpty(path: string): Promise<Profile> {
  return existsSync(path) ? readProfile(path) : {};
}

/** Writes atomically (temp file + rename) with owner-only permissions on POSIX. */
export async function writeProfile(path: string, profile: Profile): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(profile, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(tmp, path);
}

export function validateField(key: string, value: string): { key: string; value: string } {
  const k = key.trim();
  if (!k) throw new ProfileError("Field name must not be empty.");
  if (k.length > MAX_KEY_LENGTH) {
    throw new ProfileError(`Field name is longer than ${MAX_KEY_LENGTH} characters.`);
  }
  if (value.length > MAX_VALUE_LENGTH) {
    throw new ProfileError(`Value is longer than ${MAX_VALUE_LENGTH} characters.`);
  }
  return { key: k, value };
}

export async function saveProfileField(
  path: string,
  key: string,
  value: string,
): Promise<{ created: boolean; previous?: Profile[string] }> {
  const field = validateField(key, value);
  const profile = await readProfileOrEmpty(path);
  const previous = profile[field.key];
  profile[field.key] = field.value;
  await writeProfile(path, profile);
  return { created: previous === undefined, previous };
}

/** Creates profile.json from the example. Never overwrites an existing profile. */
export async function initProfile(path: string): Promise<{ created: boolean }> {
  if (existsSync(path)) return { created: false };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, await readExampleProfile(), { encoding: "utf8", mode: 0o600, flag: "wx" });
  return { created: true };
}

export function looksLikeExample(profile: Profile): boolean {
  return Object.values(profile).some((v) => EXAMPLE_MARKERS.includes(String(v)));
}
