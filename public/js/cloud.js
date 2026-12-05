/**
 * Keeps the shopkeeper's khata in their own Firestore account:
 *   users/{uid}/bills/{id}, users/{uid}/payments/{id}, users/{uid}/suppliers/{key}
 *
 * The phone's copy (store.js) stays the instant source for every screen.
 * Changes made here are written to Firestore (queued while offline); changes
 * made on another phone arrive through live listeners. Firestore security
 * rules (firestore.rules) let each user read and write only their own data.
 */
import { firebaseServices } from './firebase.js';
import { getData, mergeData, onStoreChange, setCollection, takeUnclaimedData, useAccount } from './store.js';

export const COLLECTIONS = ['bills', 'payments', 'suppliers'];
const BATCH_LIMIT = 400; // Firestore allows 500 writes per batch
const docId = (collection, record) => (collection === 'suppliers' ? record.key : record.id);

let stopListening = [];

/** Strips anything Firestore can't store (undefined) and keeps plain JSON. */
const plain = (record) => JSON.parse(JSON.stringify(record));

async function writeAll(db, sdk, uid, writes) {
  for (let start = 0; start < writes.length; start += BATCH_LIMIT) {
    const batch = sdk.writeBatch(db);
    for (const write of writes.slice(start, start + BATCH_LIMIT)) {
      const ref = sdk.doc(db, 'users', uid, write.collection, write.id);
      if (write.record) batch.set(ref, plain(write.record));
      else batch.delete(ref);
    }
    await batch.commit();
  }
}

/**
 * Starts syncing for a signed-in user. `onRemoteChange` runs when data
 * arrives from another device; `onError` gets a short message to show.
 */
export async function startSync(user, { onRemoteChange, onError }) {
  const { db, storeSdk: sdk } = firebaseServices();
  const uid = user.uid;
  stopSync();
  useAccount(uid); // instant: this account's copy on the phone

  const reportFailure = (error) => {
    console.warn('Sync failed', error?.code ?? error);
    onError?.(error?.code === 'permission-denied'
      ? 'Your khata could not be saved to your account. Please sign in again.'
      : 'Saved on this phone. It will reach your account when the internet is back.');
  };

  // Every change on this phone goes to Firestore. Not awaited: offline writes wait in Firestore's queue.
  onStoreChange((change) => {
    if (change.type === 'put') {
      const id = docId(change.collection, change.record);
      sdk.setDoc(sdk.doc(db, 'users', uid, change.collection, id), plain(change.record)).catch(reportFailure);
    } else if (change.type === 'delete') {
      sdk.deleteDoc(sdk.doc(db, 'users', uid, change.collection, change.id)).catch(reportFailure);
    } else if (change.type === 'replace') {
      replaceRemote(db, sdk, uid, change.data).catch(reportFailure);
    }
  });

  // Bills entered on this phone before signing in belong to whoever signs in first.
  const unclaimed = takeUnclaimedData();
  if (unclaimed) {
    mergeData(unclaimed);
    const writes = COLLECTIONS.flatMap((collection) =>
      unclaimed[collection].map((record) => ({ collection, id: docId(collection, record), record })),
    );
    writeAll(db, sdk, uid, writes).catch(reportFailure);
  }

  sdk.setDoc(
    sdk.doc(db, 'users', uid),
    { provider: user.providerData?.[0]?.providerId ?? '', lastSignInAt: sdk.serverTimestamp() },
    { merge: true },
  ).catch(() => {});

  // Live copies of each collection. The first snapshot may come from Firestore's offline cache.
  let firstLoads = COLLECTIONS.length;
  await new Promise((resolve) => {
    stopListening = COLLECTIONS.map((collection) =>
      sdk.onSnapshot(
        sdk.collection(db, 'users', uid, collection),
        (snapshot) => {
          const records = snapshot.docs.map((d) => d.data());
          // An empty offline cache (new browser storage) must not blank a khata the phone already has.
          const unconfirmedEmpty = snapshot.metadata.fromCache && records.length === 0 && getData()[collection].length > 0;
          const changed = unconfirmedEmpty ? false : setCollection(collection, records);
          if (firstLoads > 0) {
            firstLoads -= 1;
            if (firstLoads === 0) resolve();
          } else if (changed && !snapshot.metadata.hasPendingWrites) {
            onRemoteChange?.();
          }
        },
        (error) => {
          reportFailure(error);
          if (firstLoads > 0) {
            firstLoads = 0;
            resolve();
          }
        },
      ),
    );
    setTimeout(resolve, 4000); // never hold the app on a slow network: the phone's copy is already shown
  });
}

/** Makes the account match `data` exactly (sample shop, restore from backup, or clear). */
async function replaceRemote(db, sdk, uid, data) {
  const writes = [];
  for (const collection of COLLECTIONS) {
    const existing = await sdk.getDocs(sdk.collection(db, 'users', uid, collection));
    const keep = new Set(data[collection].map((record) => docId(collection, record)));
    for (const d of existing.docs) if (!keep.has(d.id)) writes.push({ collection, id: d.id });
    for (const record of data[collection]) writes.push({ collection, id: docId(collection, record), record });
  }
  await writeAll(db, sdk, uid, writes);
}

export function stopSync() {
  for (const stop of stopListening) stop();
  stopListening = [];
  onStoreChange(null);
}
