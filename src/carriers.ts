/**
 * The carriers as Colisée draws them: a short name ("Colissimo Domicile" and "Colissimo (LaPoste)" are Colissimo) and
 * an initial on a disc of the carrier's own colour. A carrier not listed keeps its name, on a grey disc. The colours
 * come from each carrier's own logo (its website's logo file, or the one on Wikipedia), checked 11 Dec 2026.
 */
export type CarrierMark = {
  name: string;
  initial: string;
  color: string;
  ink?: string;
  /** For words on the colour, where the disc's ink is too faint to read. */
  wordInk?: string;
};

const CARRIERS: {test: RegExp; mark: CarrierMark}[] = [
  {test: /mondial relay/i, mark: {name: 'Mondial Relay', initial: 'M', color: '#96144a'}},
  // Shop2Shop is Chronopost's pick-up point service: one carrier.
  {test: /chronopost|shop2shop/i, mark: {name: 'Chronopost', initial: 'C', color: '#00a9e3', wordInk: '#0b0b0b'}},
  // Vinted Go's dark teal (its site's header), apart from Vinted's own disc.
  {test: /vinted go/i, mark: {name: 'Vinted Go', initial: 'V', color: '#004654'}},
  {test: /colissimo/i, mark: {name: 'Colissimo', initial: 'C', color: '#ffcb05', ink: '#003da5'}},
  {test: /la poste/i, mark: {name: 'La Poste', initial: 'P', color: '#003da5', ink: '#ffcb05'}},
  {test: /relais colis/i, mark: {name: 'Relais Colis', initial: 'R', color: '#e52a40'}},
  {test: /\bdpd\b/i, mark: {name: 'DPD', initial: 'D', color: '#dc0032'}},
  {test: /orange connex/i, mark: {name: 'Orange Connex', initial: 'O', color: '#eb661c', wordInk: '#0b0b0b'}},
  {test: /\bdhl\b/i, mark: {name: 'DHL', initial: 'D', color: '#fecc00', ink: '#d50029'}},
  // Amazon's own drivers: its site's disc.
  {test: /^amazon/i, mark: {name: 'Amazon', initial: 'a', color: '#ff9900', ink: '#131921'}},
  {test: /\bgls\b/i, mark: {name: 'GLS', initial: 'G', color: '#061ab1', ink: '#ffd101'}},
];

/** A carrier's short name, initial and colours, from the name a site or carrier page gives. */
export const carrierMark = (carrier: string): CarrierMark =>
  CARRIERS.find(entry => entry.test.test(carrier))?.mark ?? {
    name: carrier,
    initial: carrier.trim().charAt(0).toUpperCase(),
    color: '#5a5a57',
  };
