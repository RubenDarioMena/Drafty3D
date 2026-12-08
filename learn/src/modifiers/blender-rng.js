const MASK_48 = (1n << 48n) - 1n;
const MULTIPLIER = 0x5deece66dn;
const INCREMENT = 0xbn;
const SCRAMBLE_MULTIPLIER = 0xdeece66d0000n;
const SCRAMBLE_INCREMENT = 0x2bbb62dc5101n;
const SCRAMBLE_TABLE = Uint8Array.from([
  162, 160, 25, 59, 248, 235, 170, 238, 243, 28, 103, 40, 29, 237, 0, 222,
  149, 46, 220, 63, 58, 130, 53, 77, 108, 186, 54, 208, 246, 12, 121, 50,
  209, 89, 244, 8, 139, 99, 137, 47, 184, 180, 151, 131, 242, 143, 24, 199,
  81, 20, 101, 135, 72, 32, 66, 168, 128, 181, 64, 19, 178, 34, 126, 87,
  188, 127, 107, 157, 134, 76, 200, 219, 124, 213, 37, 78, 90, 85, 116, 80,
  205, 179, 122, 187, 195, 203, 182, 226, 228, 236, 253, 152, 11, 150, 211, 158,
  92, 161, 100, 241, 129, 97, 225, 196, 36, 114, 73, 140, 144, 75, 132, 52,
  56, 171, 120, 202, 31, 1, 215, 147, 17, 193, 88, 169, 49, 249, 68, 109,
  191, 51, 156, 95, 9, 148, 163, 133, 6, 198, 154, 30, 123, 70, 21, 48,
  39, 43, 27, 113, 60, 91, 214, 111, 98, 172, 79, 194, 192, 14, 177, 35,
  167, 223, 71, 176, 119, 105, 5, 233, 230, 231, 118, 115, 15, 254, 110, 155,
  86, 239, 18, 165, 55, 252, 174, 217, 3, 142, 221, 16, 185, 206, 201, 141,
  218, 42, 189, 104, 23, 159, 190, 212, 10, 204, 210, 232, 67, 61, 112, 183,
  2, 125, 153, 216, 13, 96, 138, 4, 44, 62, 146, 229, 175, 83, 7, 224,
  41, 166, 197, 227, 245, 247, 74, 65, 38, 106, 22, 94, 82, 45, 33, 173,
  240, 145, 255, 234, 84, 250, 102, 26, 69, 57, 207, 117, 164, 136, 251, 93,
]);

export function blenderStringHash(value) {
  let hash = 5381;
  const bytes = new TextEncoder().encode(value);
  for (const byte of bytes) {
    const signedByte = byte > 127 ? byte - 256 : byte;
    hash = (Math.imul(hash, 33) + signedByte) >>> 0;
  }
  return hash;
}

export function createBlenderRngFromSeed(value) {
  if (!Number.isInteger(value)) throw new RangeError('Blender RNG seed must be an integer');
  const seed = BigInt(value >>> 0);
  const table = seed => BigInt(SCRAMBLE_TABLE[Number(seed & 0xffn)]);
  const scramble = value => (value * SCRAMBLE_MULTIPLIER + SCRAMBLE_INCREMENT) & 0xffffffffffffffffn;
  let mixed = scramble((seed + table(seed)) & 0xffffffffn);
  mixed = ((mixed >> 17n) & 0x7fffffffn) + table(mixed >> 17n);
  mixed = scramble(mixed);
  mixed = ((mixed >> 17n) & 0x7fffffffn) + table(mixed >> 17n);
  return createBlenderRngRaw(Number(mixed));
}

// BLI_rng_new seeds the LCG directly, without the noise-table mixing of new_srandom.
export function createBlenderRngRaw(seed) {
  if (!Number.isInteger(seed)) throw new RangeError('Blender RNG seed must be an integer');
  let state = (BigInt(seed >>> 0) << 16n) | 0x330en;
  const getUint = () => {
    state = (state * MULTIPLIER + INCREMENT) & MASK_48;
    return Number((state >> 17n) & 0x7fffffffn);
  };
  return {
    getUint,
    getFloat: () => Math.fround(getUint() / 0x80000000),
  };
}

export function createBlenderRng(name) {
  return createBlenderRngFromSeed(blenderStringHash(name)).getFloat;
}

// BLI_array_randomize swaps every slot (including the first) with a slot
// sampled from the entire array.
export function shuffleBlenderArray(order, seed) {
  const rng = createBlenderRngRaw(seed);
  for (let i = order.length - 1; i >= 0; i--) {
    const j = rng.getUint() % order.length;
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
