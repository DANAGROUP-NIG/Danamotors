import { cleanPartNumber, partNumberKey } from './partNumber';

describe('part number cleaning and matching', () => {
  it('turns a no-break space into a space and drops hidden characters', () => {
    expect(cleanPartNumber('0K2A116510A ')).toBe('0K2A116510A');
    expect(cleanPartNumber(' 0K566 12121 ')).toBe('0K566 12121');
    expect(cleanPartNumber('8611​02T000\t')).toBe('861102T000');
  });

  it('keeps single spaces and hyphens that belong to the number', () => {
    expect(cleanPartNumber('0K081 33211')).toBe('0K081 33211');
    expect(cleanPartNumber('86110-2T000')).toBe('86110-2T000');
  });

  it('compares letters and digits only, in upper case', () => {
    expect(partNumberKey('0K566 12121')).toBe(partNumberKey('0K56612121'));
    expect(partNumberKey('175/70 R 14')).toBe(partNumberKey('175/70R14'));
    expect(partNumberKey('86110-2t000')).toBe('861102T000');
    expect(partNumberKey('0K2A116510A ')).toBe('0K2A116510A');
    expect(partNumberKey('96610H9100')).not.toBe(partNumberKey('96610H9100-L'));
  });
});
