export interface PoWChallenge {
  salt: string;
  difficulty: number;
  expires_at: number;
  signature: string;
}

export interface PoWSolution {
  salt: string;
  nonce: string;
  expires_at: number;
  signature: string;
}

// Compact, high-performance pure TypeScript SHA-256 implementation
// Works seamlessly in all environments (HTTP, HTTPS, Web Workers, mobile, iframe)
function sha256(ascii: string): string {
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let i = 0;
  let j = 0;

  let result = '';

  const words: number[] = [];
  const asciiBitLength = ascii.length * 8;

  let hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;

  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (i = 0; i < ascii.length; i++) {
    j = ascii.charCodeAt(i);
    if (j >> 8) return ''; // Only ASCII is used for salt:nonce
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];

      const s0 =
        (w15 ? ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3) : 0) | 0;
      const s1 =
        (w2 ? ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10) : 0) | 0;

      w[i] =
        i < 16
          ? w[i]
          : (((w[i - 16] + s0) | 0) + ((w[i - 7] + s1) | 0)) | 0;

      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const s1h =
        ((hash[4] >>> 6) | (hash[4] << 26)) ^
        ((hash[4] >>> 11) | (hash[4] << 21)) ^
        ((hash[4] >>> 25) | (hash[4] << 7));
      const s0h =
        ((hash[0] >>> 2) | (hash[0] << 30)) ^
        ((hash[0] >>> 13) | (hash[0] << 19)) ^
        ((hash[0] >>> 22) | (hash[0] << 10));

      const temp1 = ((((hash[7] + s1h) | 0) + ch) | 0) + (((k[i] + w[i]) | 0) | 0);
      const temp2 = (s0h + maj) | 0;

      hash = [
        (temp1 + temp2) | 0,
        hash[0],
        hash[1],
        hash[2],
        (hash[3] + temp1) | 0,
        hash[4],
        hash[5],
        hash[6],
      ];
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }

  return result;
}

/**
 * Solves a Proof-of-Work challenge by iterating nonces until the hash
 * matches the required number of leading zeros.
 * Yields briefly every 10,000 iterations to keep the UI smooth and responsive.
 */
export async function solvePoW(
  challenge: PoWChallenge,
  onProgress?: (iterations: number) => void
): Promise<PoWSolution> {
  const prefix = '0'.repeat(challenge.difficulty);
  const { salt, expires_at, signature } = challenge;

  let nonce = 0;
  const batchSize = 10000;

  return new Promise<PoWSolution>((resolve) => {
    function processBatch() {
      const limit = nonce + batchSize;
      while (nonce < limit) {
        const nonceStr = nonce.toString();
        const candidate = `${salt}:${nonceStr}`;
        const hash = sha256(candidate);

        if (hash.startsWith(prefix)) {
          resolve({
            salt,
            nonce: nonceStr,
            expires_at,
            signature,
          });
          return;
        }

        nonce++;
      }

      if (onProgress) {
        onProgress(nonce);
      }

      // Yield control briefly to ensure UI remains responsive
      setTimeout(processBatch, 0);
    }

    processBatch();
  });
}
