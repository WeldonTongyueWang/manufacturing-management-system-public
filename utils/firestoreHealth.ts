/**
 * Firestore health utilities are disabled to keep the build lightweight.
 */
export const isFirestoreOnline = async (): Promise<boolean> => {
  return false;
};

export const initializeHealthDoc = async () => {
  return;
};
