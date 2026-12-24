// Next ships this browser build of crypto-browserify for browser runtimes without SubtleCrypto.
const { pbkdf2 } = require("next/dist/compiled/crypto-browserify") as Pick<typeof import("node:crypto"), "pbkdf2">;

export function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, rounds: number) {
  return new Promise<Uint8Array>((resolve, reject) => {
    pbkdf2(password, salt, rounds, 32, "sha256", (error, output) => {
      if (error) reject(error);
      else resolve(output);
    });
  });
}
