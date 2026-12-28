// SIZE, OPACITY and FLOW stretch until FLOW ends where the Dry Media button ends.
export function installToolbarSliders() {
  const boxes = () => ['brush-size', 'brush-opacity', 'brush-flow']
    .map((id) => document.getElementById(id)?.closest('.slider-container'));
  const fit = () => {
    const list = boxes(), dry = document.getElementById('btn-dry')?.getBoundingClientRect();
    if (!dry?.width || list.some((b) => !b || !b.getBoundingClientRect().width)) return;
    const first = list[0].getBoundingClientRect().left;
    const gap = list[1].getBoundingClientRect().left - list[0].getBoundingClientRect().right;
    const dots = document.getElementById('toggle-sensitivity')?.getBoundingClientRect().width || 0;
    const after = dots ? dots + gap + 8 : 0; // room for the ⋮ button that follows FLOW
    const width = Math.floor((Math.min(dry.right, window.innerWidth - 4 - after) - first - gap * 2) / 3);
    if (width < 60) return;
    list.forEach((b) => b.classList.add('fit-slider'));
    list.forEach((b) => Object.assign(b.style, { width: `${width}px`, minWidth: `${width}px`, flex: `0 0 ${width}px` }));
  };
  window.addEventListener('resize', () => setTimeout(fit, 150));
  document.addEventListener('click', () => setTimeout(fit, 120), true);
  setTimeout(fit, 600);
  setTimeout(fit, 2000);
}
