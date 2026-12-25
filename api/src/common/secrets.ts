/** Refuses keys that are too short, look like the placeholders shipped in examples, or have almost no variety. */
const PLACEHOLDER = /change-?me|generate-a-random|another-random|replace|example|your[-_ ]?(secret|key)|test-secret|test-enc|password|secret-secret|0{8,}|1234567/i;
export function assertStrongSecret(name: string, value: string | undefined): string {
  if (!value || value.length < 32) throw new Error(`${name} (>= 32 chars) is required`);
  if (PLACEHOLDER.test(value) || new Set(value).size < 12) throw new Error(`${name} looks like a placeholder or is too predictable. Generate one with: openssl rand -hex 32`);
  return value;
}
