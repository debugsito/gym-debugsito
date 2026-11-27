/** Keep screen on during active workout. */
let pending: Promise<WakeLockSentinel> | null = null;
let sentinel: WakeLockSentinel | null = null;

export async function requestWakeLock(): Promise<boolean> {
  if (!navigator.wakeLock) return false;
  if (sentinel?.released) {
    pending = null;
    sentinel = null;
  }
  const request = pending ??= navigator.wakeLock.request('screen');
  try {
    const lock = await request;
    if (pending !== request) return false;
    if (sentinel !== lock) {
      sentinel = lock;
      lock.addEventListener('release', () => {
        if (sentinel === lock) {
          pending = null;
          sentinel = null;
        }
      });
    }
    return !lock.released;
  } catch {
    if (pending === request) pending = null;
    return false;
  }
}

export async function releaseWakeLock(): Promise<void> {
  const request = pending;
  pending = null;
  sentinel = null;
  try {
    const lock = await request;
    await lock?.release();
  } catch {
    /* Denied or already released by the browser. */
  }
}

export function wakeLockActive(): boolean {
  return !!sentinel && !sentinel.released;
}
