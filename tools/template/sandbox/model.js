// What every scene model shares, with no DOM and no three.js: the words its sentences are
// built from and the checks that refuse a value or a preset it does not know.

// "1 file", "3 files".
export const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const capital = word => word[0].toUpperCase() + word.slice(1);

export function within(stops, value, name) {
  if (!stops.includes(value)) throw new RangeError(`${name} must be one of ${stops.join(', ')}`);
}

const plain = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// A preset is a plain object holding only fields the scene knows.
export function checkPreset(scene, preset, fields) {
  if (!plain(preset)) throw new RangeError(`${scene} preset must be a plain object`);
  const unknown = Object.keys(preset).filter(field => !fields.includes(field));
  if (unknown.length) throw new RangeError(`unknown ${scene} preset field: ${unknown.join(', ')}`);
}
