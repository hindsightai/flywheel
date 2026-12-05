/** Background tabs release long-lived HTTP connections so foreground requests can still run. */
export function whilePageVisible(start: () => () => void): () => void {
  let stop: (() => void) | undefined;
  const sync = () => {
    if (document.visibilityState === "hidden") {
      stop?.();
      stop = undefined;
    } else {
      stop ??= start();
    }
  };
  document.addEventListener("visibilitychange", sync);
  sync();
  return () => {
    document.removeEventListener("visibilitychange", sync);
    stop?.();
  };
}
