import axios, { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { SELLER_PUBLISH_BLOCKS } from '@mercaria/shared-types';
import { apiPublishBlock } from '../../../lib/api/client';
import en from '../../../lib/i18n/locales/en.json';
import { PUBLISH_BLOCK_KEYS } from '../publish-block';

function lookup(key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);
}

function refusal(details: unknown): AxiosError {
  const error = new AxiosError('Request failed', 'ERR_BAD_REQUEST');
  error.response = { data: { success: false, details }, status: 409 } as AxiosError['response'];
  return error;
}

describe('seller publish refusals', () => {
  it('has words for every reason the server can give, and they exist in the English bundle', () => {
    for (const block of SELLER_PUBLISH_BLOCKS) {
      expect(typeof lookup(PUBLISH_BLOCK_KEYS[block])).toBe('string');
    }
  });

  it('reads the reason from a 409 refusal', () => {
    for (const block of SELLER_PUBLISH_BLOCKS) {
      expect(apiPublishBlock(refusal({ reason: 'seller_publish_blocked', blockedBy: block }))).toBe(
        block,
      );
    }
  });

  it('ignores any other error, and a reason it does not know', () => {
    expect(apiPublishBlock(new Error('boom'))).toBeUndefined();
    expect(
      apiPublishBlock(refusal({ reason: 'seller_not_activated', sellers: [] })),
    ).toBeUndefined();
    expect(
      apiPublishBlock(refusal({ reason: 'seller_publish_blocked', blockedBy: 'something_new' })),
    ).toBeUndefined();
    expect(axios.isAxiosError(refusal({}))).toBe(true);
  });
});
