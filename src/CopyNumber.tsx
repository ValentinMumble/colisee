import {useState} from 'react';

/**
 * The tracking number, which copies itself when tapped: Parcel, for one, offers to add a delivery for a number just
 * copied when it opens.
 */
export const CopyNumber = ({number, what = 'tracking number'}: {number: string; what?: string}) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The browser refused the clipboard: the number stays readable on the carrier's line.
    }
  };

  return (
    <button type="button" className="number" onClick={copy} title={`Copy the ${what}`}>
      {copied ? 'Copied' : number}
      {!copied && (
        <svg className="copy" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 4h6v6H4zM2 8V2h6" />
        </svg>
      )}
    </button>
  );
};
