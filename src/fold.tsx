import {useState} from 'react';

/** What is folded away on this device: a list of names under a key (localStorage). */
export const readFolded = (key: string): string[] => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');

    return Array.isArray(kept) ? kept.filter(name => 'string' === typeof name) : [];
  } catch {
    return [];
  }
};

export const keepFolded = (key: string, names: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(names));
  } catch {
    // Not kept: they are open again at the next visit.
  }
};

const SECTIONS_KEY = 'colisee.foldedSections';

/** Whether a section is folded, kept for the next visit, and what folds or opens it. */
export const useFold = (name: string): [boolean, () => void] => {
  const [isFolded, setFolded] = useState(() => readFolded(SECTIONS_KEY).includes(name));
  const toggle = () => {
    const others = readFolded(SECTIONS_KEY).filter(each => each !== name);
    keepFolded(SECTIONS_KEY, isFolded ? others : [...others, name]);
    setFolded(!isFolded);
  };

  return [isFolded, toggle];
};

/** On a heading that folds: down when folded, up when open (its button's `aria-expanded` turns it). */
export const Chevron = () => (
  <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M2 4l4 4 4-4" />
  </svg>
);
