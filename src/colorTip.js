// Coloured brush stamps: a tip that carries its own colours is painted with them.
export function isColorTip(tip) {
  if (!tip?.getContext) return false;
  const ver = tip._tipVersion || 0;
  if (tip._colorCheck?.ver === ver) return tip._colorCheck.value;
  const d = tip.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, tip.width, tip.height).data;
  let painted = 0, coloured = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 40) continue;
    painted++;
    if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 40) coloured++;
  }
  const value = painted > 0 && coloured > painted * 0.05;
  tip._colorCheck = { ver, value };
  return value;
}

// An imported picture without transparency: cut away its plain background.
export function cutBackground(data) {
  const w = data.width, h = data.height, d = data.data;
  const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, i) => s + d[i + c], 0) / 4);
  for (let i = 0; i < d.length; i += 4) {
    const dist = Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
    d[i + 3] = Math.min(d[i + 3], Math.max(0, (dist - 12) * 6));
  }
}
