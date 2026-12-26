// Test fixture: a scene with a square floor and one of each new kit control, so
// the browser tests can drive a choice, a switch and a range stop. It is served
// only by the dev harness, never shipped. The controls, and the floor
// the stage drew, are on window.__controls.
export function mount(host, { kit, THREE }) {
  const stage = kit.stage(host, { label: 'A controls scene with a square floor.', radius: 3, floor: 'grid' });
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const box = new THREE.Mesh(geometry, kit.solid('#79C3F0'));
  stage.scene.add(box);

  const controls = kit.controls(host);
  const mode = controls.choice({
    name: 'mode', label: 'Placement mode', value: 'ring',
    options: [{ value: 'ring', label: 'Ring' }, { value: 'mod', label: 'Modulo' }, { value: 'jump', label: 'Jump hash' }],
  });
  const labels = controls.toggle({ name: 'labels', label: 'Show every label on the stage', checked: false });
  const level = controls.stops({ name: 'level', label: 'Level', stops: [1, 2, 3, 4], value: 2, valueText: n => `level ${n}` });
  const status = controls.status();
  const say = () => status.set({ strong: `${mode.value} / ${labels.checked ? 'labels' : 'no labels'}`, rest: `level ${level.value}` });
  mode.onChange(say); labels.onChange(say); level.onChange(say);
  say();
  const floors = () => stage.scene.children.filter(o => /GridHelper$/.test(o.type)).map(o => {
    o.geometry.computeBoundingBox();
    const { min, max } = o.geometry.boundingBox;
    return { type: o.type, width: max.x - min.x, depth: max.z - min.z };
  });
  window.__controls = { mode, labels, level, floors };

  return { dispose() { geometry.dispose(); stage.dispose(); } };
}
