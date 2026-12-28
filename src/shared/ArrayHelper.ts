/* eslint-disable @typescript-eslint/no-explicit-any -- callers pass many row types and pick the result type themselves */
import { UniqueIdHelper } from "./UniqueIdHelper";

export class ArrayHelper {
  static getIds(array: any[], propertyName: string): string[] {
    const result = new Set<string>();
    for (const item of array) {
      const id = item[propertyName]?.toString();
      if (!UniqueIdHelper.isMissing(id)) result.add(id);
    }
    return [...result];
  }

  static getOne(array: any[], propertyName: string, value: any): any {
    for (const item of array || []) if (item[propertyName] === value) return item;
    return null;
  }

  static getAll(array: any[], propertyName: string, value: any): any[] {
    return (array || []).filter(item => item[propertyName] === value);
  }
}
