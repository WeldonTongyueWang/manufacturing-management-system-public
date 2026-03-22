export interface FirestoreDoc {
  id?: string;
  [key: string]: any;
}

// Updated to accept optional query constraints (sorting, limits)
export const listDocs = async <T>(_collectionName: string, _constraints: unknown[] = []): Promise<T[]> => {
  console.warn('Firestore listDocs called but Firestore is disabled.');
  return [];
};

export const upsertDoc = async (collectionName: string, id: string, payload: any) => {
  console.warn(`Skipped Firestore upsert for ${collectionName}/${id}`, payload);
};

export const addDocAutoId = async (collectionName: string, payload: any) => {
  console.warn(`Skipped Firestore addDoc for ${collectionName}`, payload);
  return `stub-${Date.now()}`;
};
