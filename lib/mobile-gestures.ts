type Point = { x: number; y: number };

export function mobileGesture(start: Point, end: Point, surface: 'records' | 'detail'): 'refresh' | 'back' | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (surface === 'records' && dy >= 90 && Math.abs(dx) < dy / 2) return 'refresh';
  if (surface === 'detail' && start.x <= 24 && dx >= 90 && Math.abs(dy) < dx / 2) return 'back';
  return null;
}
