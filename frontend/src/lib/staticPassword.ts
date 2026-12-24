const iterations = 120_000;
const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export function randomHex(size: number) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

export async function passwordHash(password: string, salt: string) {
  const saltBytes = Uint8Array.from(salt.match(/../g) ?? [], (byte) => parseInt(byte, 16));
  const bytes = encoder.encode(password);
  if (globalThis.crypto?.subtle) {
    const key = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveBits"]);
    const result = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, key, 256);
    return hex(new Uint8Array(result));
  }
  const { pbkdf2Sha256 } = await import("./staticPasswordFallback");
  return hex(await pbkdf2Sha256(bytes, saltBytes, iterations));
}

export function sameHash(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}
