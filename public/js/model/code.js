// A sync code: 125 random bits, written as 25 characters of Crockford base32. The alphabet has
// no I, L, O or U, so a code that is read from one screen and typed on another has no two
// characters that look the same.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 25;

// 256 is a multiple of 32, so the five low bits of a random byte are five random bits.
export const newCode = () =>
  [...crypto.getRandomValues(new Uint8Array(LENGTH))]
    .map((byte) => ALPHABET[byte & 31])
    .join("");

// The code in a link or in what a reader typed, or nothing when the text is not a code. Case,
// dashes and spaces state nothing. O is read as 0, and I and L are read as 1.
export const readCode = (text) => {
  const code = text
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  const whole = code.length === LENGTH && [...code].every((one) => ALPHABET.includes(one));
  return whole ? code : null;
};

// Five groups of five, which is how a code is shown and how a link states it.
export const grouped = (code) => code.match(/.{5}/g).join("-");
