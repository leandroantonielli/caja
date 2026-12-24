export type TreemapItem = { id: string; name: string; amount: number };

export type TreemapRect = TreemapItem & { x: number; y: number; w: number; h: number };

export function treemap(items: TreemapItem[], width: number, height: number): TreemapRect[] {
  const data = items.filter((item) => item.amount > 0).sort((a, b) => b.amount - a.amount);
  const total = data.reduce((sum, item) => sum + item.amount, 0);
  if (total <= 0 || width <= 0 || height <= 0) return [];
  const nodes = data.map((item) => ({ ...item, area: (item.amount / total) * width * height }));
  const rects: TreemapRect[] = [];

  const walk = (list: typeof nodes, x: number, y: number, w: number, h: number) => {
    if (list.length === 0 || w <= 0 || h <= 0) return;
    if (list.length === 1) {
      const only = list[0];
      rects.push({ id: only.id, name: only.name, amount: only.amount, x, y, w, h });
      return;
    }
    const area = list.reduce((sum, item) => sum + item.area, 0);
    let cursor = 0;
    let split = 0;
    for (; split < list.length - 1; split += 1) {
      if (cursor + list[split].area >= area / 2) break;
      cursor += list[split].area;
    }
    const left = list.slice(0, split + 1);
    const right = list.slice(split + 1);
    const leftArea = left.reduce((sum, item) => sum + item.area, 0);
    const ratio = leftArea / area;
    if (w < h) {
      const leftHeight = h * ratio;
      walk(left, x, y, w, leftHeight);
      walk(right, x, y + leftHeight, w, h - leftHeight);
    } else {
      const leftWidth = w * ratio;
      walk(left, x, y, leftWidth, h);
      walk(right, x + leftWidth, y, w - leftWidth, h);
    }
  };

  walk(nodes, 0, 0, width, height);
  return rects;
}
