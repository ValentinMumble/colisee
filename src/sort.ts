import {useState} from 'react';

/** A sort the tab keeps for the next visit (localStorage, under `key`): the first one until you pick another. */
export const useSavedSort = <Sort extends string>(key: string, sorts: readonly {id: Sort; label: string}[]) => {
  const [sort, setSort] = useState<Sort>(() => {
    try {
      const saved = localStorage.getItem(key);

      return sorts.find(entry => entry.id === saved)?.id ?? sorts[0].id;
    } catch {
      return sorts[0].id;
    }
  });
  const choose = (next: Sort) => {
    setSort(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Not kept: the next visit sorts by the first.
    }
  };

  return [sort, choose] as const;
};
