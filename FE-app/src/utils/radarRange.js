// Thang đo của radar cứu hộ, tính bằng mét. Logic thuần để test được bằng Node.
export const RANGE_STEPS = [10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 1000, 2000, 5000, 10000];

const DEFAULT_RANGE_M = 50;

const smallestFitting = (distanceM) =>
  RANGE_STEPS.find((step) => distanceM <= step * 0.85) || RANGE_STEPS[RANGE_STEPS.length - 1];

/**
 * Thang đo tự động theo cự ly phao đang chọn: càng tới gần càng phóng to.
 * Phóng to chậm hơn thu nhỏ một chút để thang không nhảy qua lại khi cự ly dao động.
 */
export function autoRange(distanceM, previousM = null) {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM)) return previousM || DEFAULT_RANGE_M;
  const fit = smallestFitting(distanceM);
  if (previousM && fit < previousM) return smallestFitting(distanceM * 1.2);
  return fit;
}

/** Thang kế tiếp khi bấm nút: direction = -1 phóng to, +1 thu nhỏ. */
export function stepRange(currentM, direction) {
  const next = direction < 0
    ? [...RANGE_STEPS].reverse().find((step) => step < currentM)
    : RANGE_STEPS.find((step) => step > currentM);
  return next || currentM;
}
