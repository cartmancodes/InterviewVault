// How the built-site check uses the hnsw scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, ACCENT } from '../template/sandbox/kit.js';
import { create } from '../template/sandbox/scenes/hnsw.model.js';
import { press, setStop, setSwitch } from '../sandbox-browser.mjs';

// Vectors and links are the line colour. The query, the search path and the vectors it found are
// the accent, and every start state has a query and a search, so both are always drawn.
export const drawn = () => ({ line: BLUEPRINT.line, colours: [ACCENT] });

export const steps = [
  { name: 'adding 40 more vectors', act: figure => press(figure, '[data-action="add"]') },
  { name: 'moving the search breadth to its last stop', act: figure => setStop(figure, 'breadth', 'max') },
  // Every preset shows the switch. Off from the preset's start, or on for a preset that starts with it off.
  { name: 'switching the upper layers off', act: (figure, page, preset) => setSwitch(figure, 'upper', !create(preset).upperLayers) },
  { name: 'trying another query', act: figure => press(figure, '[data-action="query"]') },
];
