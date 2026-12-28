import * as ExpoCrypto from 'expo-crypto';

import { createRequestId, isUuidV4 } from './uuid';

describe('uuid utils', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('menghasilkan UUID v4 yang valid dan berbeda pada tiap panggilan', () => {
    const first = createRequestId();
    const second = createRequestId();

    expect(isUuidV4(first)).toBe(true);
    expect(isUuidV4(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  it('tetap menghasilkan UUID v4 valid saat ExpoCrypto.randomUUID gagal', () => {
    jest.spyOn(ExpoCrypto, 'randomUUID').mockImplementation(() => {
      throw new Error('native unavailable');
    });

    const fallbackId = createRequestId();
    expect(isUuidV4(fallbackId)).toBe(true);
  });
});
