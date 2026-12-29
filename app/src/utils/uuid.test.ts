import * as ExpoCrypto from 'expo-crypto';

import { createRequestId, isUuidV4 } from './uuid';

describe('uuid utilities', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('generates distinct valid UUID v4 values on consecutive calls', () => {
    const first = createRequestId();
    const second = createRequestId();

    expect(isUuidV4(first)).toBe(true);
    expect(isUuidV4(second)).toBe(true);
    expect(first).not.toBe(second);
  });

  it('falls back cleanly to a valid UUID v4 when ExpoCrypto.randomUUID throws', () => {
    jest.spyOn(ExpoCrypto, 'randomUUID').mockImplementation(() => {
      throw new Error('native unavailable');
    });

    const fallbackId = createRequestId();
    expect(isUuidV4(fallbackId)).toBe(true);
  });
});
