// CPython's _random MT19937 implementation, used by Blender's Python UV operators.
const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;

function uint32(value) { return value >>> 0; }

function keyFromSeed(seed) {
  let value = BigInt(Math.trunc(seed));
  if (value < 0n) value = -value;
  const words = [];
  do { words.push(Number(value & 0xffffffffn)); value >>= 32n; } while (value);
  return words;
}

/** Match random.Random(integer).random() for Blender's `random.seed(seed)` calls. */
export function createPythonRandom(seed = 0) {
  const state = new Uint32Array(N);
  state[0] = 19650218;
  for (let i = 1; i < N; i++) state[i] = uint32(Math.imul(1812433253, state[i - 1] ^ (state[i - 1] >>> 30)) + i);
  const key = keyFromSeed(seed);
  let i = 1, j = 0, k = Math.max(N, key.length);
  for (; k; k--) {
    state[i] = uint32((state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1664525)) + key[j] + j);
    i++; j++;
    if (i >= N) { state[0] = state[N - 1]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (k = N - 1; k; k--) {
    state[i] = uint32((state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1566083941)) - i);
    i++;
    if (i >= N) { state[0] = state[N - 1]; i = 1; }
  }
  state[0] = UPPER_MASK;
  let index = N;
  const nextInt = () => {
    if (index >= N) {
      for (let kk = 0; kk < N - M; kk++) {
        const y = (state[kk] & UPPER_MASK) | (state[kk + 1] & LOWER_MASK);
        state[kk] = uint32(state[kk + M] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0));
      }
      for (let kk = N - M; kk < N - 1; kk++) {
        const y = (state[kk] & UPPER_MASK) | (state[kk + 1] & LOWER_MASK);
        state[kk] = uint32(state[kk + (M - N)] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0));
      }
      const y = (state[N - 1] & UPPER_MASK) | (state[0] & LOWER_MASK);
      state[N - 1] = uint32(state[M - 1] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0));
      index = 0;
    }
    let y = state[index++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return uint32(y);
  };
  return () => {
    const a = nextInt() >>> 5;
    const b = nextInt() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  };
}
