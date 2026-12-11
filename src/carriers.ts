/**
 * The carriers as Colisée draws them: a short name ("Colissimo Domicile" and "Colissimo (LaPoste)" are Colissimo) and
 * an initial on a disc of the carrier's own colour. A carrier not listed keeps its name, on a grey disc.
 */
export type CarrierMark = {name: string; initial: string; color: string; ink?: string};

const CARRIERS: {test: RegExp; mark: CarrierMark}[] = [
  {test: /mondial relay/i, mark: {name: 'Mondial Relay', initial: 'M', color: '#e30613'}},
  // Shop2Shop is Chronopost's pick-up point service: one carrier.
  {test: /chronopost|shop2shop/i, mark: {name: 'Chronopost', initial: 'C', color: '#1d3f8f'}},
  {test: /vinted go/i, mark: {name: 'Vinted Go', initial: 'V', color: '#007782'}},
  {test: /colissimo/i, mark: {name: 'Colissimo', initial: 'C', color: '#f7a600', ink: '#1a1a1a'}},
  {test: /la poste/i, mark: {name: 'La Poste', initial: 'P', color: '#ffcd00', ink: '#003da5'}},
  {test: /relais colis/i, mark: {name: 'Relais Colis', initial: 'R', color: '#6c2c84'}},
  {test: /\bdpd\b/i, mark: {name: 'DPD', initial: 'D', color: '#dc0032'}},
  {test: /orange connex/i, mark: {name: 'Orange Connex', initial: 'O', color: '#ff7900', ink: '#1a1a1a'}},
  {test: /\bdhl\b/i, mark: {name: 'DHL', initial: 'D', color: '#ffcc00', ink: '#d40511'}},
  {test: /\bgls\b/i, mark: {name: 'GLS', initial: 'G', color: '#061ab1', ink: '#ffd100'}},
];

/** A carrier's short name, initial and colours, from the name a site or carrier page gives. */
export const carrierMark = (carrier: string): CarrierMark =>
  CARRIERS.find(entry => entry.test.test(carrier))?.mark ?? {
    name: carrier,
    initial: carrier.trim().charAt(0).toUpperCase(),
    color: '#5a5a57',
  };
