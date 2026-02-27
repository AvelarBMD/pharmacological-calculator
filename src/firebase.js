import { initializeApp, getApps, deleteApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  serverTimestamp
} from 'firebase/firestore';

const STORAGE_PREFIX = "ldx_day:";

// Strip prefix → Firestore doc ID (e.g., "ldx_day:2024-01-15" → "2024-01-15")
const toDocId = (key) => key.replace(STORAGE_PREFIX, '');
// Add prefix back from Firestore doc ID (e.g., "2024-01-15" → "ldx_day:2024-01-15")
const fromDocId = (id) => STORAGE_PREFIX + id;

let _app = null;
let _auth = null;
let _db = null;

export const initFirebase = (config) => {
  try {
    // Clean up previous instance
    if (_app) {
      deleteApp(_app);
      _app = null; _auth = null; _db = null;
    }
    _app = initializeApp(config, 'pharmcalc');
    _auth = getAuth(_app);
    _db = getFirestore(_app);
    return { auth: _auth, db: _db };
  } catch (e) {
    console.error('[Firebase] Init error:', e);
    return null;
  }
};

export const getFirebaseAuth = () => _auth;
export const getFirebaseDb = () => _db;

export const signInWithGoogle = async () => {
  if (!_auth) return null;
  const provider = new GoogleAuthProvider();
  try {
    const result = await signInWithPopup(_auth, provider);
    return result.user;
  } catch (e) {
    console.error('[Firebase] Sign-in error:', e);
    return null;
  }
};

export const signOutUser = async () => {
  if (!_auth) return;
  await signOut(_auth);
};

export const subscribeToAuth = (callback) => {
  if (!_auth) return () => {};
  return onAuthStateChanged(_auth, callback);
};

// Migrate all localStorage data to Firestore (called on first login when Firestore is empty)
export const migrateLocalStorageToFirestore = async (db, uid) => {
  try {
    const snap = await getDocs(collection(db, `users/${uid}/entries`));
    if (!snap.empty) return; // Already has cloud data, skip migration

    const localKeys = Object.keys(localStorage).filter(k => k.startsWith(STORAGE_PREFIX));
    if (localKeys.length === 0) return;

    for (const key of localKeys) {
      const value = localStorage.getItem(key);
      if (value) {
        await setDoc(doc(db, `users/${uid}/entries`, toDocId(key)), {
          value,
          updatedAt: serverTimestamp(),
          migratedFrom: 'localStorage'
        });
      }
    }
    console.log(`[Firebase] Migrated ${localKeys.length} entries to Firestore`);
  } catch (e) {
    console.error('[Firebase] Migration error:', e);
  }
};

// Firestore-backed storage (with localStorage cache for offline resilience)
export const createFirestoreStorage = (db, uid) => ({
  list: async (prefix) => {
    try {
      const snap = await getDocs(collection(db, `users/${uid}/entries`));
      // Reconstruct full keys from doc IDs and filter by prefix
      const keys = snap.docs
        .map(d => fromDocId(d.id))
        .filter(k => k.startsWith(prefix));
      return { keys };
    } catch (e) {
      console.error('[Firestore] list error, falling back to localStorage:', e);
      return { keys: Object.keys(localStorage).filter(k => k.startsWith(prefix)) };
    }
  },
  get: async (key) => {
    try {
      const snap = await getDoc(doc(db, `users/${uid}/entries`, toDocId(key)));
      if (!snap.exists()) return null;
      const value = snap.data().value;
      localStorage.setItem(key, value); // Update local cache
      return { value };
    } catch (e) {
      console.error('[Firestore] get error, falling back to localStorage:', e);
      const v = localStorage.getItem(key);
      return v ? { value: v } : null;
    }
  },
  set: async (key, value) => {
    try {
      await setDoc(doc(db, `users/${uid}/entries`, toDocId(key)), {
        value,
        updatedAt: serverTimestamp()
      });
      localStorage.setItem(key, value); // Keep local cache in sync
      return true;
    } catch (e) {
      console.error('[Firestore] set error, saving to localStorage only:', e);
      localStorage.setItem(key, value);
      return true;
    }
  },
  delete: async (key) => {
    try {
      await deleteDoc(doc(db, `users/${uid}/entries`, toDocId(key)));
      localStorage.removeItem(key);
      return true;
    } catch (e) {
      console.error('[Firestore] delete error:', e);
      localStorage.removeItem(key);
      return true;
    }
  }
});

// Pure localStorage storage (default/offline fallback)
export const createLocalStorage = () => ({
  list: async (prefix) => ({
    keys: Object.keys(localStorage).filter(k => k.startsWith(prefix))
  }),
  get: async (key) => {
    const v = localStorage.getItem(key);
    return v ? { value: v } : null;
  },
  set: async (key, val) => { localStorage.setItem(key, val); return true; },
  delete: async (key) => { localStorage.removeItem(key); return true; }
});
