import { describe, expect, it } from 'vitest';
import { instant, offsetLabel, placeOf, toZone, venueZone } from './venueTime';

describe('venueZone', () => {
  it('places a venue by its country where the country has one zone', () => {
    expect(venueZone('BR', 'Beach Elite Itapema')).toBe('America/Sao_Paulo');
    expect(venueZone('DE', 'BPT Elite16 Hamburg')).toBe('Europe/Berlin');
    expect(venueZone('CK', 'BPT Futures Rarotonga')).toBe('Pacific/Rarotonga');
  });

  it('places the named venues of countries that span zones', () => {
    expect(venueZone('AU', 'Adelaide')).toBe('Australia/Adelaide');
    expect(venueZone('AU', 'BPT Futures Coolangatta')).toBe('Australia/Brisbane');
    expect(venueZone('MX', 'BPT Elite Quintana Roo')).toBe('America/Cancun');
    expect(venueZone('MX', 'BPT Challenge Nayarit')).toBe('America/Mexico_City');
    expect(venueZone('US', 'BPT Elite Newport Beach')).toBe('America/Los_Angeles');
    expect(venueZone('US', 'BPT Futures Pompano Beach')).toBe('America/New_York');
    expect(venueZone('CA', 'BPT Elite16 Montreal')).toBe('America/Toronto');
  });

  it('leaves an unnamed venue in a split country unplaced rather than guess', () => {
    // Los Cabos is three hours from Cancún; Perth two from Sydney.
    expect(venueZone('MX', 'BPT Challenge Los Cabos')).toBeNull();
    expect(venueZone('AU', 'BPT Futures Perth')).toBeNull();
    expect(venueZone('US', 'AVP Chicago')).toBeNull();
    expect(venueZone('CA', 'BPT Challenge Vancouver')).toBeNull();
  });

  it('keeps the islands of a country with a mainland zone apart', () => {
    expect(venueZone('FR', 'BPT Futures Tahiti')).toBe('Pacific/Tahiti');
    expect(venueZone('FR', 'BPT Futures Montpellier')).toBe('Europe/Paris');
    expect(venueZone('ES', 'BPT Futures Tenerife')).toBe('Atlantic/Canary');
    expect(venueZone('ES', 'BPT Futures Madrid')).toBe('Europe/Madrid');
  });

  it('a named venue counts only in its own country', () => {
    // "Adelaide" in another country is not South Australia.
    expect(venueZone('ZA', 'Adelaide')).toBe('Africa/Johannesburg');
  });

  it('places nothing without a country, or in one the table does not know', () => {
    expect(venueZone(null, 'BPT Futures Bridlington')).toBeNull();
    expect(venueZone('GB', 'BPT Futures Bridlington')).toBeNull();
  });
});

describe('placeOf', () => {
  it('takes the series off the front', () => {
    expect(placeOf('Beach Elite Itapema')).toBe('Itapema');
    expect(placeOf('BPT Elite16 Hamburg')).toBe('Hamburg');
    expect(placeOf('BPT Futures Bondues Lille Métropole')).toBe('Bondues Lille Métropole');
    expect(placeOf('FIVB BVB U18 WCHs The Hague')).toBe('The Hague');
  });

  it('and the country or a note off the end', () => {
    expect(placeOf('FIVB BVB U21 WCHs - Puebla, Mexico')).toBe('Puebla');
    expect(placeOf('BPT Futures Rarotonga (Postponed to 2026)')).toBe('Rarotonga');
  });

  it('takes off the Finals, which FIVB has named three ways', () => {
    expect(placeOf('BPT Finals Doha 2023')).toBe('Doha');
    expect(placeOf('BPT The Finals Doha')).toBe('Doha');
    expect(placeOf('Doha Beach Pro Tour Finals 2022')).toBe('Doha');
  });

  it('and a series as FIVB has misspelt it', () => {
    expect(placeOf('BPT Elite 16 Montreal')).toBe('Montreal');
    expect(placeOf('FIVB BVB U19 WCHS Shangluo')).toBe('Shangluo');
  });

  it('and the year, the draw and the number of an event', () => {
    expect(placeOf('Paris 2024')).toBe('Paris');
    expect(placeOf('The Hague / Men')).toBe('The Hague');
    expect(placeOf('Sofia - Women')).toBe('Sofia');
    expect(placeOf('Dubai 1st')).toBe('Dubai');
    expect(placeOf('Cancun Hub - 2nd event')).toBe('Cancun Hub');
    expect(placeOf('Xiamen Open / Men')).toBe('Xiamen');
    expect(placeOf('Bangkok Open 2018')).toBe('Bangkok');
    expect(placeOf("Seoul Women's Challenger")).toBe('Seoul');
  });

  it('keeps a name that is only a place', () => {
    for (const place of ['Adelaide', 'Long Beach', 'Stare Jablonki', 'Knokke-Heist']) expect(placeOf(place)).toBe(place);
    expect(placeOf('BPT Futures Mt. Maunganui Beach')).toBe('Mt. Maunganui Beach');
  });

  it('has no place where the name gives none', () => {
    expect(placeOf('FIVB BVB U21 WCHS')).toBeNull();
  });
});

describe('instant and toZone', () => {
  it('reads a venue clock in its own zone', () => {
    expect(new Date(instant('2026-12-10', '10:00', 'America/Sao_Paulo')).toISOString()).toBe('2026-12-10T13:00:00.000Z');
    // Half-hour zone, in its summer.
    expect(new Date(instant('2025-11-14', '09:00', 'Australia/Adelaide')).toISOString()).toBe('2025-11-13T22:30:00.000Z');
  });

  it('moves the clock and, past midnight, the day', () => {
    expect(toZone('2026-12-10', '10:00', 'America/Sao_Paulo', 'Europe/London')).toEqual({ date: '2026-12-10', time: '13:00' });
    expect(toZone('2026-12-10', '10:00', 'America/Sao_Paulo', 'Australia/Sydney')).toEqual({ date: '2026-12-11', time: '00:00' });
    expect(toZone('2026-12-10', '10:00', 'America/Sao_Paulo', 'America/Los_Angeles')).toEqual({ date: '2026-12-10', time: '05:00' });
    expect(toZone('2026-12-10', '10:00', 'America/Sao_Paulo', 'America/Sao_Paulo')).toEqual({ date: '2026-12-10', time: '10:00' });
  });

  it('lands on the right side of a change of clocks', () => {
    // Berlin goes from 02:00 to 03:00 on 29 March 2026 and back on 25 October.
    expect(new Date(instant('2026-03-29', '01:30', 'Europe/Berlin')).toISOString()).toBe('2026-03-29T00:30:00.000Z');
    expect(new Date(instant('2026-03-29', '09:00', 'Europe/Berlin')).toISOString()).toBe('2026-03-29T07:00:00.000Z');
    expect(new Date(instant('2026-10-25', '09:00', 'Europe/Berlin')).toISOString()).toBe('2026-10-25T08:00:00.000Z');
    // The reader's clocks changing between two matches of the same evening
    // at a venue whose clocks do not: 00:30Z, then 01:30Z.
    expect(toZone('2026-03-28', '21:30', 'America/Sao_Paulo', 'Europe/Berlin')).toEqual({ date: '2026-03-29', time: '01:30' });
    expect(toZone('2026-03-28', '22:30', 'America/Sao_Paulo', 'Europe/Berlin')).toEqual({ date: '2026-03-29', time: '03:30' });
  });
});

describe('offsetLabel', () => {
  it('names the offset as a clock prints it', () => {
    const at = Date.parse('2026-12-10T12:00:00Z');
    expect(offsetLabel(at, 'America/Sao_Paulo')).toBe('UTC−3');
    expect(offsetLabel(at, 'Asia/Kolkata')).toBe('UTC+5:30');
    expect(offsetLabel(at, 'Europe/London')).toBe('UTC');
  });
});
