// How the built-site check uses the geo-cells scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, ACCENT } from '../template/sandbox/kit.js';
import { create } from '../template/sandbox/scenes/geo-cells.model.js';
import { press, setStop, setSwitch } from '../sandbox-browser.mjs';

// Cells the search does not read are the line colour. Every cell it reads, an empty one too, is
// marked in the accent (a pad, with the cell's bar on top when it holds places), and so are the
// edges of each bar holding places the search missed: every preset reads at least one cell, so
// both colours are always drawn. The search point's pin is the line colour on a dark edge.
export const drawn = () => ({ line: BLUEPRINT.line, colours: [ACCENT] });

export const steps = [
  // The radius first. A lone cell read can be a few pixels across on a phone, at the finest cells or
  // under a small circle's dark band; at the largest radius every preset misses places round it,
  // and their cells are outlined in the accent, so no state the check measures rests on that cell.
  { name: 'moving the search radius to its last stop', act: figure => setStop(figure, 'radius', 'max') },
  { name: 'moving the search point', act: figure => press(figure, '[data-action="move"]') },
  { name: 'moving the cell size to its last stop', act: figure => setStop(figure, 'cell', 'max') },
  // Every preset shows the switch. Off from a preset that starts with it on, or on from one that starts with it off.
  { name: 'switching the neighbouring cells', act: (figure, page, preset) => setSwitch(figure, 'neighbours', !create(preset).neighbours) },
];
