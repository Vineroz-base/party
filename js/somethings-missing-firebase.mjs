import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  getDatabase,
  get,
  onChildAdded,
  onValue,
  push,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  set
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyBmj-_hMVfz70jZU67Ugd1aRZodckJUj6A",
  authDomain: "github-party.firebaseapp.com",
  databaseURL: "https://github-party-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "github-party",
  storageBucket: "github-party.firebasestorage.app",
  messagingSenderId: "301660898316",
  appId: "1:301660898316:web:aee18e9b10d5cf89239a29",
  measurementId: "G-1E7L3P0M2Q"
};

const app = initializeApp(firebaseConfig, "somethings-missing");
export const database = getDatabase(app);
const auth = getAuth(app);
export const authReady = signInAnonymously(auth);
export const stateRef = ref(database, "somethingsMissing/state");
export const masterCommandRef = ref(database, "somethingsMissing/commands/master");
const engineCandidateRef = ref(database, "somethingsMissing/engineCandidate");
const engineClaimResultRef = ref(database, "somethingsMissing/engineClaimResult");
let serverTimeOffset = 0;

onValue(ref(database, ".info/serverTimeOffset"), snapshot => {
  serverTimeOffset = snapshot.val() || 0;
});

export function serverNow() {
  return Date.now() + serverTimeOffset;
}

export function currentAuthUid() {
  return auth.currentUser?.uid || null;
}

export function subscribeToState(callback, onError) {
  return onValue(stateRef, callback, onError);
}

export async function writeState(state) {
  await set(stateRef, state);
}

export async function readState() {
  const snapshot = await get(stateRef);
  return snapshot.exists() ? snapshot.val() : null;
}

export async function announceEngineCandidate(uid) {
  await set(engineCandidateRef, { uid });
}

export function subscribeToEngineCandidate(callback, onError) {
  return onValue(engineCandidateRef, callback, onError);
}

export function subscribeToEngineClaimResult(callback, onError) {
  return onValue(engineClaimResultRef, callback, onError);
}

export async function writeEngineClaimResult(result) {
  await set(engineClaimResultRef, result);
}

export async function claimState(update) {
  return runTransaction(stateRef, update, { applyLocally: false });
}

export async function submitMasterCommand(command, pinHash, onQueued) {
  const commandRefWithId = push(masterCommandRef);
  onQueued?.(commandRefWithId.key);
  await set(commandRefWithId, {
    ...command,
    pinHash,
    requestedAt: serverTimestamp()
  });
  return commandRefWithId.key;
}

export function subscribeToCommands(callback, onError) {
  return onChildAdded(masterCommandRef, callback, onError);
}

export async function removeCommand(key) {
  await remove(ref(database, `somethingsMissing/commands/master/${key}`));
}
