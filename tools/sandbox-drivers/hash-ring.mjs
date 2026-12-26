// How the built-site check uses the hash ring: what a drawn stage holds, and the
// three things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, COLORS } from '../template/sandbox/kit.js';
import { BAND_OPACITY } from '../template/sandbox/scenes/hash-ring.js';
import { blend, press, setStop } from '../sandbox-browser.mjs';

// The line colour, and the arc bands in the database colours as they land on the stage.
export const drawn = () => ({ line: BLUEPRINT.line, colours: COLORS.map(color => blend(color, BLUEPRINT.stage, BAND_OPACITY)) });

export const steps = [
  { name: 'removing a database', act: figure => press(figure, '[data-remove]') },
  { name: 'adding a database', act: figure => press(figure, '[data-action="add"]') },
  { name: 'moving the virtual nodes control', act: figure => setStop(figure, 'vnodes', 'max') },
];
