import {useState, type FormEvent} from 'react';
import {
  isNumberCarrier,
  NUMBER_CARRIERS,
  postcodeIn,
  readTypedNumber,
  type NumberCarrier,
  type TypedNumber,
} from '../api/_lib/numbers.ts';
import type {Order} from '../api/_lib/orders.ts';

/** A number to save: as typed (or the link holding it), its carrier, and Mondial Relay's postcode. */
export type GivenNumber = {text: string; typed: TypedNumber; carrier?: NumberCarrier; postcode?: string};

/** A purchase sent back: the return parcel's number, or none given. */
export type GivenReturn = {given?: GivenNumber};

type NumberFormProps = {
  order: Order;
  onClose: () => void;
} & (
  | {
      forReturn?: false;
      /** Saves the number, or takes away the one you gave (null). */
      onSave: (given: GivenNumber | null) => void;
    }
  | {
      /** The parcel you sent back: its number is not needed, and Remove takes the whole mark away. */
      forReturn: true;
      onSave: (sent: GivenReturn | null) => void;
    }
);

/**
 * A parcel's tracking number, typed or pasted, or the link a shop gives: the number in it shows under the field, with
 * its carrier chosen from its shape, for you to change. Mondial Relay's page opens only with the postcode of the point
 * the parcel goes to: with your home's, it finds nothing.
 */
export const NumberForm = (props: NumberFormProps) => {
  const {order, onClose, forReturn} = props;
  const yours = forReturn
    ? (order.returned?.trackingNumber ?? '')
    : order.numberByYou
      ? (order.trackingNumber ?? '')
      : '';
  const [text, setText] = useState(yours);
  const [picked, setPicked] = useState<string>(
    yours ? ((forReturn ? order.returned?.carrier : order.carrier) ?? 'other') : '',
  );
  const [postcode, setPostcode] = useState(
    yours ? (postcodeIn((forReturn ? order.returned : order)?.trackingUrl) ?? '') : '',
  );
  const typed = readTypedNumber(text);
  const choice = picked || typed?.carrier || 'other';
  const carrier = isNumberCarrier(choice) ? choice : undefined;

  const given = typed && {
    text: text.trim(),
    typed,
    carrier,
    postcode: 'Mondial Relay' === carrier ? postcode.trim() : undefined,
  };
  // A return needs no number: left empty, it is only marked sent back.
  const canSave = forReturn ? !text.trim() || Boolean(given) : Boolean(given);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    if (props.forReturn) props.onSave({given});
    else if (given) props.onSave(given);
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
        placeholder={forReturn ? 'Return tracking number or link (optional)' : 'Tracking number or link'}
        aria-label={forReturn ? 'Return tracking number or link' : 'Tracking number or link'}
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
          placeholder="Pick-up postcode"
          aria-label="Postcode of the pick-up point it goes to"
        />
      )}
      <button type="submit" className="save" disabled={!canSave}>
        {forReturn && !order.returned ? 'Sent back' : 'Save'}
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      {(forReturn ? order.returned : yours) && (
        <button
          type="button"
          onClick={() => {
            props.onSave(null);
            onClose();
          }}
        >
          {forReturn ? 'Not sent back' : 'Remove'}
        </button>
      )}
      {typed?.link && <p>Number {typed.number}</p>}
      {text.trim() && !typed && <p>No tracking number in it yet.</p>}
    </form>
  );
};
