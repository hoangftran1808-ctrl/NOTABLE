import type { BoundingBox, InkPoint } from '../types/notebook';

/**
 * Chạy song song danh sách tác vụ bất đồng bộ với giới hạn đồng thời (concurrency),
 * bảo toàn 100% thứ tự kết quả gốc và truyền lỗi (reject) nếu bất kỳ worker nào thất bại.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  onItemDone?: (completed: number, total: number) => void
): Promise<R[]> {
  if (!items || items.length === 0) {
    return [];
  }

  const total = items.length;
  const limit = Math.min(
    total,
    Math.max(1, Number.isFinite(concurrency) ? Math.floor(concurrency) : 1)
  );
  const results = new Array<R>(total);
  let nextIndex = 0;
  let completed = 0;

  const runWorker = async (): Promise<void> => {
    while (true) {
      const currentIndex = nextIndex;
      if (currentIndex >= total) break;
      nextIndex += 1;

      const value = await worker(items[currentIndex], currentIndex);
      results[currentIndex] = value;
      completed += 1;
      onItemDone?.(completed, total);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

/**
 * Lọc bớt các điểm thừa nằm quá sát nhau trên nét mực để giảm kích thước JSON
 * và tăng tốc render/eraser/lasso, luôn giữ nguyên điểm đầu & điểm cuối.
 */
export function decimateStrokePoints(
  points: readonly InkPoint[],
  minDistance = 1.5
): InkPoint[] {
  if (!points || points.length === 0) {
    return [];
  }
  if (points.length <= 2 || !Number.isFinite(minDistance) || minDistance <= 0) {
    return [...points];
  }

  const minDistSq = minDistance * minDistance;
  const kept: InkPoint[] = [points[0]];
  let lastKept = points[0];

  for (let i = 1; i < points.length - 1; i++) {
    const pt = points[i];
    const dx = pt.x - lastKept.x;
    const dy = pt.y - lastKept.y;
    if (dx * dx + dy * dy >= minDistSq) {
      kept.push(pt);
      lastKept = pt;
    }
  }

  kept.push(points[points.length - 1]);
  return kept;
}

/**
 * Kiểm tra giao cắt AABB giữa bounding box của một đối tượng và vùng nhìn thế giới (viewportWorld),
 * hỗ trợ tọa độ âm (giấy vô hạn), hộp kích thước 0 (chấm mực đơn) và vùng đệm padding.
 */
export function isBoundingBoxInViewport(
  box: BoundingBox,
  viewportWorld: BoundingBox,
  padding = 0
): boolean {
  const pad = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  return (
    box.x + box.width >= viewportWorld.x - pad &&
    box.x <= viewportWorld.x + viewportWorld.width + pad &&
    box.y + box.height >= viewportWorld.y - pad &&
    box.y <= viewportWorld.y + viewportWorld.height + pad
  );
}

/**
 * Bộ đệm LRU gọn nhẹ dựa trên thứ tự chèn của JavaScript Map.
 * Hỗ trợ đầy đủ giá trị falsy (0, "", false, null).
 */
export class SimpleLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly store: Map<K, V>;

  constructor(maxEntries = 100) {
    this.maxEntries = Math.max(
      1,
      Number.isFinite(maxEntries) ? Math.floor(maxEntries) : 100
    );
    this.store = new Map<K, V>();
  }

  get size(): number {
    return this.store.size;
  }

  get(key: K): V | undefined {
    if (!this.store.has(key)) {
      return undefined;
    }
    const val = this.store.get(key) as V;
    this.store.delete(key);
    this.store.set(key, val);
    return val;
  }

  set(key: K, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined && !this.store.has(oldestKey as K)) {
        break;
      }
      this.store.delete(oldestKey as K);
    }
    this.store.set(key, value);
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}
