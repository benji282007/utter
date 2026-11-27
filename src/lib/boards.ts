import { collection, deleteDoc, doc, onSnapshot, orderBy, query, setDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { getDb, watchUser } from './firebase';
import { createStore, uid } from './store';

export type Board = { id: string; title: string; phrases: string[]; createdAt: number; source?: string };

/**
 * Boards live in Firestore (users/{uid}/boards) with an offline persistent cache, so a board made
 * on the laptop shows up on the tablet and still opens with no signal. A local copy keeps them
 * available before sign-in finishes. Boards not yet confirmed by the server are marked pending.
 */
const local = createStore<{ boards: Board[]; pending: string[] }>('utter.boards', { boards: [], pending: [] });

let currentUid: string | null = null;
const uidListeners = new Set<(u: string | null) => void>();
watchUser((u) => {
  currentUid = u?.uid ?? null;
  if (currentUid) uploadPending(currentUid);
  uidListeners.forEach((l) => l(currentUid));
});

const markSynced = (id: string) => local.set((s) => ({ ...s, pending: (s.pending ?? []).filter((p) => p !== id) }));

function write(user: string, b: Board) {
  const db = getDb();
  if (!db) return;
  setDoc(doc(db, 'users', user, 'boards', b.id), b)
    .then(() => markSynced(b.id))
    .catch((e) => console.warn(e));
}

/** Once signed in, upload only boards that never reached the server. */
function uploadPending(user: string) {
  const { boards, pending = [] } = local.get();
  boards.filter((b) => pending.includes(b.id)).forEach((b) => write(user, b));
}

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
      { includeMetadataChanges: false },
      (snap) => {
        const boards = snap.docs.map((d) => d.data() as Board);
        setRemote(boards);
        // A confirmed server snapshot is the truth: drop local copies deleted elsewhere (keep pending ones).
        if (!snap.metadata.fromCache) {
          const ids = new Set(boards.map((b) => b.id));
          local.set((s) => {
            const pending = s.pending ?? [];
            return { ...s, boards: s.boards.filter((b) => ids.has(b.id) || pending.includes(b.id)) };
          });
        }
      },
      (e) => {
        console.warn('Board sync unavailable', e);
        setRemote(null);
      },
    );
  }, [user]);

  if (!remote) return { boards: localState.boards, synced: false };
  const byId = new Map<string, Board>();
  localState.boards.forEach((b) => byId.set(b.id, b));
  remote.forEach((b) => byId.set(b.id, b));
  return { boards: [...byId.values()].sort((a, b) => b.createdAt - a.createdAt), synced: true };
}

export async function saveBoard(b: Omit<Board, 'id' | 'createdAt'>): Promise<Board> {
  const board: Board = { ...b, id: uid(), createdAt: Date.now() };
  local.set((s) => ({ boards: [board, ...s.boards], pending: [...(s.pending ?? []), board.id] }));
  if (currentUid) write(currentUid, board);
  return board;
}

export async function removeBoard(id: string) {
  local.set((s) => ({ boards: s.boards.filter((b) => b.id !== id), pending: (s.pending ?? []).filter((p) => p !== id) }));
  const db = getDb();
  if (db && currentUid) deleteDoc(doc(db, 'users', currentUid, 'boards', id)).catch((e) => console.warn(e));
}
