import { Component } from '../../types';

export interface ItemMasterDoc {
  id: string;
  name: string;
  category: string;
  internalCategoryCode: string;
  unit: string;
  subcategory: string;
  default_unit: string;
  status: string;
  schemaVersion: number;
  source: string;
  createdAt?: any;
  updatedAt?: any;
}

export const seedIngredientsFromConstants = async (sourceData: Component[]) => {
  console.warn('Firestore seeding skipped. No ingredients were written.');
  return { created: 0, skipped: sourceData.length, errors: [] as string[] };
};

export const listMasterIngredients = async (): Promise<Component[]> => {
  console.warn('Firestore ingredient listing skipped; returning empty list.');
  return [];
};
