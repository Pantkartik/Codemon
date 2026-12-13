/**
 * The stock y-socket.io provider forwards EVERY awareness update to the server, including the
 * ones it just received from the server or from another tab over BroadcastChannel (it applies
 * those with itself as origin). That makes each client an echo of everyone else's carets, which
 * lets the server mis-attribute a caret and puts a wrong (sometimes the viewer's own) name on it.
 * Swap the provider's listener for one that only forwards this client's own changes.
 */
export function guardAwarenessRelay(provider) {
  const original = provider.awarenessUpdate;
  if (typeof original !== "function" || original.guarded) return provider;
  const guarded = (changes, origin) => {
    if (origin === provider) return;
    original(changes, origin);
  };
  guarded.guarded = true;
  provider.awareness.off("update", original);
  provider.awareness.on("update", guarded);
  provider.awarenessUpdate = guarded;
  return provider;
}
