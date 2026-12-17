/** An offset in words: `day 7` for a whole day, else `30 hours`. */
export const offsetWords = (hours: number): string => (hours % 24 === 0 ? `day ${hours / 24}` : `${hours} hours`);

/**
 * Task G1: the offsets at which a type's result is read, in hours after one goes out, smallest first. A type with no
 * offsets reads once, at `resultAfterHours`. A type with neither reads never.
 */
export function readOffsetsOf(type: { resultAfterHours: number | null; resultReadsAtHours?: readonly number[] | null }): number[] {
  const offsets = type.resultReadsAtHours && type.resultReadsAtHours.length > 0 ? type.resultReadsAtHours : type.resultAfterHours === null ? [] : [type.resultAfterHours];
  return [...new Set(offsets)].sort((a, b) => a - b);
}
