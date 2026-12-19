/** Unknown measurements only match an unrestricted range. */
export function withinBounds(value: number | null, minimum?: number, maximum?: number) {
  return minimum === undefined && maximum === undefined ||
    value !== null && value >= (minimum ?? -Infinity) && value <= (maximum ?? Infinity);
}

/** Avoid losing exact percentage endpoints to binary rounding in an arithmetic mean. */
export function withinAverageProbability(value: number | null, minimum?: number, maximum?: number) {
  return withinBounds(value === null ? null : Number((value * 100).toFixed(12)), minimum, maximum);
}
