// What the sites' readers share: a site's code spelled out, and the days a French text names, in English.

/** A site's code for something, spelled out: "ready_to_be_shipped" as "Ready to be shipped". */
export const spelledOut = (code: string): string => {
  const words = code.replace(/[_-]+/g, ' ').trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const FRENCH_MONTHS: Record<string, string> = {
  janv: 'Jan',
  févr: 'Feb',
  mars: 'Mar',
  avr: 'Apr',
  mai: 'May',
  juin: 'Jun',
  juil: 'Jul',
  août: 'Aug',
  sept: 'Sep',
  oct: 'Oct',
  nov: 'Nov',
  déc: 'Dec',
};
const FRENCH_DAY = /(\d{1,2})\s+(janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)/gi;

/** The days a French text names, in English: "11 déc." as "11 Dec". */
export const englishDays = (text: string): string[] =>
  [...text.matchAll(FRENCH_DAY)].map(match => `${match[1]} ${FRENCH_MONTHS[match[2].toLowerCase()]}`);
