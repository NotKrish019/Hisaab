/**
 * Firebase: Google sign-in and Firestore (both on the free Spark plan).
 *
 * The SDK is Google's official modular build, pinned to one version and
 * loaded only when sign-in is set up. The service worker caches it, so a
 * signed-in shopkeeper can still open the app with no network.
 */

const SDK = 'https://www.gstatic.com/firebasejs/13.3.0';

let services = null;

/** Loads the SDK and starts Firebase with the project's web config (from /api/status). */
export async function initFirebase(config) {
  if (services) return services;
  const [appSdk, authSdk, storeSdk] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = appSdk.initializeApp(config);
  const auth = authSdk.getAuth(app);
  auth.useDeviceLanguage(); // Google's sign-in screens in the phone's language
  // Firestore keeps its own copy in the browser: writes made offline are queued and sent later.
  const db = storeSdk.initializeFirestore(app, {
    localCache: storeSdk.persistentLocalCache({ tabManager: storeSdk.persistentMultipleTabManager() }),
    ignoreUndefinedProperties: true,
  });
  services = { app, auth, db, authSdk, storeSdk };
  return services;
}

export const firebaseServices = () => services;

/** Calls back with the signed-in user, or null, now and whenever it changes. */
export function watchUser(callback) {
  return services.authSdk.onAuthStateChanged(services.auth, callback);
}

/** The user's ID token for our own API (refreshed by Firebase when near expiry). */
export async function idToken(forceRefresh = false) {
  return services?.auth.currentUser ? services.auth.currentUser.getIdToken(forceRefresh) : null;
}

export async function signInWithGoogle() {
  const { authSdk, auth } = services;
  const provider = new authSdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await authSdk.signInWithPopup(auth, provider);
  } catch (error) {
    // Some phones block pop-ups: fall back to a full-page Google sign-in.
    if (error?.code === 'auth/popup-blocked') await authSdk.signInWithRedirect(auth, provider);
    else throw error;
  }
}

/** Signs out and wipes this phone's Firestore copy (a shop phone is often shared). */
export async function signOutEverywhereOnThisPhone() {
  const { authSdk, storeSdk, auth, db } = services;
  await authSdk.signOut(auth);
  await storeSdk.terminate(db);
  await storeSdk.clearIndexedDbPersistence(db).catch(() => {});
}

/** Plain-language messages for the Firebase errors a shopkeeper can actually hit. */
export function authErrorMessage(error) {
  const messages = {
    'auth/too-many-requests': 'Too many tries. Please wait a while and try again.',
    'auth/popup-closed-by-user': 'The Google window was closed before signing in.',
    'auth/cancelled-popup-request': 'The Google window was closed before signing in.',
    'auth/network-request-failed': 'No internet connection. Connect and try again.',
    'auth/unauthorized-domain': 'This web address is not allowed to sign in yet. Add it under Firebase → Authentication → Settings → Authorized domains.',
    'auth/operation-not-allowed': 'This sign-in method is not switched on in Firebase yet.',
    'auth/user-disabled': 'This account has been switched off.',
    'auth/invalid-api-key': 'Sign-in is not set up correctly (Firebase API key). Please tell the app owner.',
  };
  const code = String(error?.code ?? '').startsWith('auth/api-key-not-valid') ? 'auth/invalid-api-key' : error?.code;
  return messages[code] ?? 'Could not sign in. Please try again.';
}
