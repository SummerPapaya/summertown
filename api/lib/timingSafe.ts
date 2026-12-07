/* Constant-time string comparison for secrets (admin token, etc.).
 *
 * `a !== b` returns as soon as the first differing character is found, so
 * response timing can leak how much of a guessed token was right. Here both
 * sides are hashed with SHA-256 first — which also hides the length of the
 * expected value — and the two fixed 32-byte digests are compared with a
 * loop that always visits every byte. Web Crypto works in Workers and in
 * Node 18+, so tests run the same code. */

const encoder = new TextEncoder();

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(value))
  );
}

export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = da.length ^ db.length;
  for (let i = 0; i < da.length; i++) {
    diff |= da[i] ^ db[i];
  }
  return diff === 0;
}
