// How the built-site check uses the count-min scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, ACCENT } from '../template/sandbox/kit.js';
import { press, setStop, choose } from '../sandbox-browser.mjs';

// Ordinary counters are the line colour, and the probed item's counters the accent: every
// preset probes an item, so both are always drawn.
export const drawn = () => ({ line: BLUEPRINT.line, colours: [ACCENT] });

// The second of the items on offer. Every preset offers the true top five, so a choice
// with fewer than two is a broken control and fails the check.
async function chooseSecondItem(figure) {
  const values = await figure.$$eval('[data-control="probe"] input', inputs => inputs.map(i => i.value));
  if (values.length < 2) throw new Error(`[data-control="probe"] offers ${values.length} items to estimate, not five`);
  await choose(figure, 'probe', values[1]);
}

export const steps = [
  { name: 'counting 200 more events', act: figure => press(figure, '[data-action="count"]') },
  { name: 'moving the width control to its last stop', act: figure => setStop(figure, 'width', 'max') },
  { name: 'moving the depth control to its last stop', act: figure => setStop(figure, 'depth', 'max') },
  { name: 'estimating the second item', act: chooseSecondItem },
];
