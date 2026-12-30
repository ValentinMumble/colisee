import {useState, type FormEvent} from 'react';
import {centsTyped} from './format.ts';

/** A sale or purchase made off the sites, as api/orders.ts takes it: a price in cents, a day as YYYY-MM-DD. */
export type InPerson = {side: 'sale' | 'purchase'; title: string; price: number; day: string};

type InPersonFormProps = {
  side: InPerson['side'];
  /** Saves it; says whether it was saved. */
  onSave: (entry: InPerson) => Promise<boolean>;
  onClose: () => void;
};

/** Today here, as a date field writes it. */
const today = (): string => new Date().toLocaleDateString('sv-SE');

/** Something you sold or bought in person, with no page to read it from: what, how much, and the day (today, unless changed). */
export const InPersonForm = ({side, onSave, onClose}: InPersonFormProps) => {
  const [title, setTitle] = useState('');
  const [typed, setTyped] = useState('');
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const price = centsTyped(typed);
  const ready = Boolean(title.trim()) && undefined !== price && Boolean(day) && day <= today();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const saved = await onSave({side, title: title.trim(), price, day});
    setBusy(false);
    if (saved) onClose();
  };

  return (
    <form
      className="number-form in-person"
      onSubmit={save}
      onKeyDown={event => {
        if ('Escape' === event.key) onClose();
      }}
    >
      <input
        className="typed"
        type="text"
        value={title}
        onChange={event => setTitle(event.target.value)}
        placeholder={'sale' === side ? 'What you sold in person' : 'What you bought in person'}
        aria-label={'sale' === side ? 'What you sold in person' : 'What you bought in person'}
        maxLength={200}
        autoComplete="off"
        autoFocus
      />
      <input
        className="money"
        type="text"
        inputMode="decimal"
        value={typed}
        onChange={event => setTyped(event.target.value)}
        placeholder="Price, €"
        aria-label="Price, in euros"
        autoComplete="off"
      />
      <input
        className="day"
        type="date"
        value={day}
        max={today()}
        onChange={event => setDay(event.target.value)}
        aria-label="Day"
      />
      <button type="submit" className="save" disabled={!ready || busy}>
        {busy ? 'Saving…' : 'Add'}
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
};
