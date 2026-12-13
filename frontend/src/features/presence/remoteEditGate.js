/**
 * Tells editor event handlers whether the Monaco content/cursor change they are seeing was caused by a
 * collaborator's edit (applied into the model by y-monaco) or by the local user.
 *
 * Monaco fires onDidChangeModelContent and onDidChangeCursorSelection for BOTH, and y-monaco applies a
 * peer's change synchronously inside the Yjs observer pass. Treating those as local input made an idle
 * viewer publish "typing" at the spot where someone else was typing (so the typist saw a second label
 * glued to their own caret), and stamped the viewer as author in blame and history for lines they never
 * touched. Yjs transactions made by the local binding carry the binding as their origin; anything else
 * (network updates, persistence) is remote.
 */
export function createRemoteEditGate(ydoc, getBinding) {
  let remote = false;
  const before = (tr) => { remote = tr.origin !== getBinding(); };
  const after = () => { remote = false; };
  ydoc.on("beforeObserverCalls", before);
  ydoc.on("afterTransaction", after);
  return {
    isRemote: () => remote,
    dispose() { ydoc.off("beforeObserverCalls", before); ydoc.off("afterTransaction", after); },
  };
}
