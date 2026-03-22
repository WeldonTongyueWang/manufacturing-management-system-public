import { Product } from '../../types';

export interface ItemProductDoc {
  sku_id: string;
  sku_name: string;
  family: string;
  category: string;
  format: string;
  default_unit: string;
  schemaVersion: number;
  source: string;
  createdAt?: any;
  updatedAt?: any;
}

export const seedProductsFromConstants = async (sourceData: Product[]) => {
  console.warn('Firestore product seeding skipped.');
  return { created: 0, skipped: sourceData.length, errors: [] as string[] };
};

export const listMasterProducts = async (): Promise<Product[]> => {
  console.warn('Firestore product listing skipped; returning empty list.');
  return [];
};
