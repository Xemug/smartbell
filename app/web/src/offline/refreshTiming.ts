/** When the saved data is read again, in ms. Tests shorten them. */
export const refreshTiming = {
  /** After opening, a ranch change or the signal's return: the screen's own requests go first. */
  start: 2000,
  /** After a write, so a run of them is followed by one refresh. */
  afterWrite: 5000,
  /** Coming back to the app sooner than this after a full refresh doesn't start another. */
  minGap: 5 * 60_000,
};
