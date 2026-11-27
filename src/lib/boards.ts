import { collection, deleteDoc, doc, onSnapshot, orderBy, query, setDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { getDb, watchUser } from './firebase';
import { createStore, uid } from './store';

export type Board = { id: string; title: string; phrases: string[]; createdAt: number; source?: string };

/**
 * Boards live in Firestore (users/{uid}/boards) with an offline persistent cache, so a board made
 * on the laptop shows up on the tablet and still opens with no signal. Without Firebase Auth they
 * fall back to this device's storage.
 */
const local = createStore<{ boards: Board[] }>('utter.boards', { boards: [] });

let currentUid: string | null = null;
const uidListeners = new Set<(u: string | null) => void>();
watchUser((u) => {
  currentUid = u?.uid ?? null;
  if (currentUid) uploadLocalOnly(currentUid);
  uidListeners.forEach((l) => l(currentUid));
});

export function useBoards(): { boards: Board[]; synced: boolean } {
  const localState = local.use();
  const [remote, setRemote] = useState<Board[] | null>(null);
  const [user, setUser] = useState<string | null>(currentUid);

  useEffect(() => {
    uidListeners.add(setUser);
    return () => void uidListeners.delete(setUser);
  }, []);

  useEffect(() => {
    const db = getDb();
    if (!db || !user) return;
    const q = query(collection(db, 'users', user, 'boards'), orderBy('createdAt', 'desc'));
    return onSnapshot(
      q,
      (snap) => setRemote(snap.docs.map((d) => d.data() as Board)),
      (e) => {
        console.warn('Board sync unavailable', e);
        setRemote(null);
      },
    );
  }, [user]);

  if (!remote) return { boards: localState.boards, synced: false };
  // Merge by id (remote wins) so a board saved before sign-in finished never disappears.
  const byId = new Map<string, Board>();
  localState.boards.forEach((b) => byId.set(b.id, b));
  remote.forEach((b) => byId.set(b.id, b));
  return { boards: [...byId.values()].sort((a, b) => b.createdAt - a.createdAt), synced: true };
}

/** Once signed in, upload boards that were only saved on this device. */
function uploadLocalOnly(user: string) {
  const db = getDb();
  if (!db) return;
  local.get().boards.forEach((b) => {
    setDoc(doc(db, 'users', user, 'boards', b.id), b, { merge: true }).catch((e) => console.warn(e));
  });
}

export async function saveBoard(b: Omit<Board, 'id' | 'createdAt'>): Promise<Board> {
  const board: Board = { ...b, id: uid(), createdAt: Date.now() };
  local.set((s) => ({ boards: [board, ...s.boards] }));
  const db = getDb();
  if (db && currentUid) {
    setDoc(doc(db, 'users', currentUid, 'boards', board.id), board).catch((e) => console.warn(e));
  }
  return board;
}

export async function removeBoard(id: string) {
  local.set((s) => ({ boards: s.boards.filter((b) => b.id !== id) }));
  const db = getDb();
  if (db && currentUid) deleteDoc(doc(db, 'users', currentUid, 'boards', id)).catch((e) => console.warn(e));
}
