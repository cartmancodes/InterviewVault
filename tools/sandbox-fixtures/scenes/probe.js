// Test fixture: the smallest scene that exercises the loader and every kind of
// kit member. It is served only by the dev harness, never shipped.
// Presets: throw (before making anything), throwAfterStage, spin (adds Spin and
// Dispose buttons: a frame callback that invalidates on every frame for 300 ms),
// home (the stage's own home view), center (the point the stage's camera turns about).
export function mount(host, { kit, THREE, preset }) {
  const counts = window.__probe ??= { mounts: 0, disposed: 0, canvases: [], ticks: 0, spun: 0 };
  if (preset.throw === true) throw new Error('probe: told to throw');

  const stage = kit.stage(host, { label: 'A probe scene with one box.', radius: 3, home: preset.home, center: preset.center });
  counts.canvases.push(stage.el.querySelector('canvas'));
  if (preset.throwAfterStage === true) throw new Error('probe: told to throw after making a stage');
  counts.mounts++;
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const box = new THREE.Mesh(geometry, kit.solid('#79C3F0'));
  box.add(kit.outline(geometry));
  stage.scene.add(box);
  stage.label('probe', 'probe-label', () => new THREE.Vector3(2, 0, 0));

  const controls = kit.controls(host);
  const go = controls.button('Go', { action: 'go', primary: true });
  const status = controls.status();
  let moves = 0, move = null;
  const moved = () => status.set({ strong: 'moved', rest: String(++moves) });

  stage.onFrame(dt => {
    if (!move) return false;
    move.t = Math.min(1, move.t + dt / 0.3);
    box.position.x = move.from + (move.to - move.from) * move.t;
    if (move.t < 1) return true;
    move = null;
    moved();
    return false;
  });
  go.addEventListener('click', () => {
    const to = box.position.x < 0.5 ? 1 : 0;
    if (stage.reducedMotion) {
      move = null;
      box.position.x = to;
      moved();
    } else move = { from: box.position.x, to, t: 0 };
    stage.invalidate();
  });

  if (preset.spin === true) {
    let spin = null;
    stage.onFrame(dt => {
      if (!spin) return false;
      counts.ticks++;
      spin.t += dt;
      stage.invalidate();
      if (spin.t < 0.3) return true;
      spin = null;
      counts.spun++;
      return false;
    });
    controls.button('Spin', { action: 'spin' }).addEventListener('click', () => { spin = { t: 0 }; stage.invalidate(); });
    controls.button('Dispose the stage', { action: 'dispose' }).addEventListener('click', () => stage.dispose());
  }

  return {
    dispose() {
      counts.disposed++;
      geometry.dispose();
      stage.dispose();
    },
  };
}
