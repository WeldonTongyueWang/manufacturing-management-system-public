type AuthUser = { email?: string | null } | null;
type AuthListener = (user: AuthUser) => void;
type Unsubscribe = () => void;

type FirebaseRuntime = {
  app: any;
  auth: any;
  db: any;
  analytics: any;
  onAuthStateChanged: (auth: any, cb: (user: AuthUser) => void) => Unsubscribe;
  signOut: (auth: any) => Promise<void>;
  sendPasswordResetEmail: (auth: any, email: string) => Promise<void>;
  createUserWithEmailAndPassword: (auth: any, email: string, password: string) => Promise<any>;
  signInWithEmailAndPassword: (auth: any, email: string, password: string) => Promise<any>;
};

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;
const readEnv = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const firebaseConfig = {
  apiKey: readEnv(env.VITE_FIREBASE_API_KEY),
  authDomain: readEnv(env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: readEnv(env.VITE_FIREBASE_PROJECT_ID),
  storageBucket: readEnv(env.VITE_FIREBASE_STORAGE_BUCKET),
  messagingSenderId: readEnv(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: readEnv(env.VITE_FIREBASE_APP_ID),
  measurementId: readEnv(env.VITE_FIREBASE_MEASUREMENT_ID),
};

const requiredConfig = Object.entries(firebaseConfig).filter(([, value]) => !value);
if (requiredConfig.length > 0) {
  const missing = requiredConfig.map(([key]) => key).join(', ');
  const message = `Missing Firebase configuration: ${missing}. Check .env/.env.local VITE_FIREBASE_* values.`;
  console.error(message);
  throw new Error(message);
}

let runtimePromise: Promise<FirebaseRuntime> | null = null;
const getRuntime = (): Promise<FirebaseRuntime> => {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const appModuleUrl = 'https://cdn.jsdelivr.net/npm/firebase@10.13.2/app/+esm';
      const authModuleUrl = 'https://cdn.jsdelivr.net/npm/firebase@10.13.2/auth/+esm';
      const firestoreModuleUrl = 'https://cdn.jsdelivr.net/npm/firebase@10.13.2/firestore/+esm';
      const analyticsModuleUrl = 'https://cdn.jsdelivr.net/npm/firebase@10.13.2/analytics/+esm';

      const appModule = await import(
        /* @vite-ignore */
        appModuleUrl
      );
      const authModule = await import(
        /* @vite-ignore */
        authModuleUrl
      );
      const firestoreModule = await import(
        /* @vite-ignore */
        firestoreModuleUrl
      );

      const app = appModule.getApps().length
        ? appModule.getApp()
        : appModule.initializeApp(firebaseConfig);
      const auth = authModule.getAuth(app);
      const db = firestoreModule.getFirestore(app);

      let analytics: any = null;
      if (typeof window !== 'undefined') {
        try {
          const analyticsModule = await import(
            /* @vite-ignore */
            analyticsModuleUrl
          );
          analytics = analyticsModule.getAnalytics(app);
        } catch (error) {
          console.error('Firebase Analytics initialization failed:', error);
        }
      }

      return {
        app,
        auth,
        db,
        analytics,
        onAuthStateChanged: authModule.onAuthStateChanged,
        signOut: authModule.signOut,
        sendPasswordResetEmail: authModule.sendPasswordResetEmail,
        createUserWithEmailAndPassword: authModule.createUserWithEmailAndPassword,
        signInWithEmailAndPassword: authModule.signInWithEmailAndPassword,
      };
    })();
  }

  return runtimePromise;
};

export const getAuth = async () => (await getRuntime()).auth;

export const auth = {
  onAuthStateChanged(listener: AuthListener): Unsubscribe {
    let unsubscribe: Unsubscribe | null = null;
    let isActive = true;

    void getRuntime()
      .then((runtime) => {
        if (!isActive) return;
        unsubscribe = runtime.onAuthStateChanged(runtime.auth, listener);
      })
      .catch((error) => {
        console.error('Firebase Auth initialization failed:', error);
      });

    return () => {
      isActive = false;
      if (unsubscribe) unsubscribe();
    };
  },

  async signOut() {
    const runtime = await getRuntime();
    await runtime.signOut(runtime.auth);
  },

  async sendPasswordResetEmail(email: string) {
    const runtime = await getRuntime();
    await runtime.sendPasswordResetEmail(runtime.auth, email);
  },

  async createUserWithEmailAndPassword(email: string, password: string) {
    const runtime = await getRuntime();
    return runtime.createUserWithEmailAndPassword(runtime.auth, email, password);
  },

  async signInWithEmailAndPassword(email: string, password: string) {
    const runtime = await getRuntime();
    return runtime.signInWithEmailAndPassword(runtime.auth, email, password);
  },
};

export const app = getRuntime().then((runtime) => runtime.app);
export const db = getRuntime().then((runtime) => runtime.db);
export const analytics = getRuntime().then((runtime) => runtime.analytics);
