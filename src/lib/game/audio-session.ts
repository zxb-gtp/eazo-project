/**
 * Client-side session registry for imported audio buffers.
 * Lets the studio hand a decoded AudioBuffer to the play screen without
 * server round-trips. Keyed by track id ("imported:<id>") or "preview".
 */
const buffers = new Map<string, AudioBuffer>();

export const audioSession = {
  set(key: string, buffer: AudioBuffer): void {
    buffers.set(key, buffer);
  },
  get(key: string): AudioBuffer | undefined {
    return buffers.get(key);
  },
  remove(key: string): void {
    buffers.delete(key);
  },
  has(key: string): boolean {
    return buffers.has(key);
  },
};
