import {useState, type FormEvent} from 'react';
import {
  isNumberCarrier,
  NUMBER_CARRIERS,
  readTypedNumber,
  type NumberCarrier,
  type TypedNumber,
} from '../api/_lib/numbers.ts';
import type {Order} from '../api/_lib/orders.ts';

/** A number to save: as typed (or the link holding it), its carrier, and Mondial Relay's postcode. */
export type GivenNumber = {text: string; typed: TypedNumber; carrier?: NumberCarrier; postcode?: string};

type NumberFormProps = {
  order: Order;
  /** Saves the number, or takes away the one you gave (null). */
  onSave: (given: GivenNumber | null) => void;
  onClose: () => void;
};

/**
 * A parcel's tracking number, typed or pasted, or the link a shop gives: the number in it shows under the field, with
 * its carrier chosen from its shape, for you to change. Mondial Relay's page opens only with the postcode it goes to.
 */
export const NumberForm = ({order, onSave, onClose}: NumberFormProps) => {
  const yours = order.numberByYou ? (order.trackingNumber ?? '') : '';
  const [text, setText] = useState(yours);
  const [picked, setPicked] = useState<string>(yours ? (order.carrier ?? 'other') : '');
  const [postcode, setPostcode] = useState('');
  const typed = readTypedNumber(text);
  const choice = picked || typed?.carrier || 'other';
  const carrier = isNumberCarrier(choice) ? choice : undefined;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!typed) return;
    onSave({text: text.trim(), typed, carrier, postcode: 'Mondial Relay' === carrier ? postcode.trim() : undefined});
    onClose();
  };

  return (
    <form
      className="number-form"
      onSubmit={save}
      onKeyDown={event => {
        if ('Escape' === event.key) onClose();
      }}
    >
      <input
        className="typed"
        type="text"
        value={text}
        onChange={event => setText(event.target.value)}
        placeholder="Tracking number or link"
        aria-label="Tracking number or link"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
      />
      <select value={choice} onChange={event => setPicked(event.target.value)} aria-label="Carrier">
        {NUMBER_CARRIERS.map(name => (
          <option key={name}>{name}</option>
        ))}
        <option value="other">Other carrier</option>
      </select>
      {'Mondial Relay' === carrier && !typed?.link && (
        <input
          className="postcode"
          type="text"
          inputMode="numeric"
          value={postcode}
          onChange={event => setPostcode(event.target.value)}
          placeholder="Postcode"
          aria-label="Postcode it goes to"
        />
      )}
      <button type="submit" className="save" disabled={!typed}>
        Save
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      {yours && (
        <button
          type="button"
          onClick={() => {
            onSave(null);
            onClose();
          }}
        >
          Remove
        </button>
      )}
      {typed?.link && <p>Number {typed.number}</p>}
      {text.trim() && !typed && <p>No tracking number in it yet.</p>}
    </form>
  );
};
