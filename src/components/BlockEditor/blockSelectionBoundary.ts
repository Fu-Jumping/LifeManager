export const resolveBlockIdAtDomBoundary = (
  container: Node,
  offset: number,
  edge: 'start' | 'end',
  getBlockId: (node: Node | null) => string | null,
): string | null => {
  const directId = getBlockId(container);
  if (directId) return directId;
  if (container.nodeType !== Node.ELEMENT_NODE) return null;
  const el = container as HTMLElement;
  const childCount = el.childNodes.length;
  if (childCount === 0) return null;
  if ((edge === 'end' && offset <= 0) || (edge === 'start' && offset >= childCount)) {
    return null;
  }
  const extractBlockId = (node: Node | null): string | null => {
    if (!node) return null;
    const id = getBlockId(node);
    if (id) return id;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const allNested = (node as HTMLElement).querySelectorAll?.('[data-block-id]');
      if (allNested && allNested.length > 0) {
        const picked = edge === 'start' ? allNested[0] : allNested[allNested.length - 1];
        return picked?.getAttribute('data-block-id') ?? null;
      }
    }
    return null;
  };
  const startIdx = edge === 'start'
    ? Math.max(0, offset)
    : Math.min(offset - 1, childCount - 1);
  const step = edge === 'start' ? 1 : -1;
  for (let idx = startIdx; idx >= 0 && idx < childCount; idx += step) {
    const found = extractBlockId(el.childNodes[idx] ?? null);
    if (found) return found;
  }
  return null;
};
