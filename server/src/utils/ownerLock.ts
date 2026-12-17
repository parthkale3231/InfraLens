const ownerOperationTails = new Map<string, Promise<void>>();

/**
 * Serializes asynchronous graph-mutating operations per ownerId within the current
 * Node.js process to prevent write-skew races (opposing edges, multi-node cycles,
 * and concurrent delete/environment mutations while creating dependencies).
 *
 * Cross-owner operations execute concurrently without blocking each other.
 */
export async function withOwnerLock<T>(
  ownerId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previousTail = ownerOperationTails.get(ownerId) ?? Promise.resolve();

  let releaseCurrent: (() => void) | undefined;
  const currentTail = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  ownerOperationTails.set(ownerId, currentTail);

  try {
    await previousTail;
    return await operation();
  } finally {
    releaseCurrent?.();
    if (ownerOperationTails.get(ownerId) === currentTail) {
      ownerOperationTails.delete(ownerId);
    }
  }
}
