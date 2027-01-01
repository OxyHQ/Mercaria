import axios from 'axios';
import { beforeEach, expect, it, vi } from 'vitest';
const transport = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock('../client', () => ({ default: transport }));
import {
  fetchListingSafety,
  fetchStoreTrader,
  saveListingSafety,
  saveStoreTrader,
  submitStoreTrader,
} from '../compliance';

beforeEach(() => vi.resetAllMocks());

function notFound() {
  return new axios.AxiosError('Not found', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 404,
  } as never);
}

it('reads "no trader profile yet" as null rather than as a failure', async () => {
  transport.get.mockResolvedValueOnce({ data: { success: true, data: null } });
  expect(await fetchStoreTrader('store-a')).toBeNull();
  expect(transport.get).toHaveBeenCalledWith('/admin/stores/store-a/compliance/trader');
});

it('refuses a failure body instead of reading it as an empty profile', async () => {
  transport.get.mockResolvedValueOnce({ data: { success: false, message: 'nope' } });
  await expect(fetchStoreTrader('store-a')).rejects.toThrow('nope');
});

it('saves and submits against the store-scoped trader routes', async () => {
  const profile = { status: 'pending' };
  transport.put.mockResolvedValueOnce({ data: { success: true, data: profile } });
  transport.post.mockResolvedValueOnce({ data: { success: true, data: profile } });
  const input = { legalName: 'A' } as never;
  expect(await saveStoreTrader('s', input)).toEqual(profile);
  expect(transport.put).toHaveBeenCalledWith('/admin/stores/s/compliance/trader', input);
  expect(await submitStoreTrader('s')).toEqual(profile);
  expect(transport.post).toHaveBeenCalledWith('/admin/stores/s/compliance/trader/submit');
});

it('treats a 404 on product safety as "nothing recorded" and any other error as an error', async () => {
  transport.get.mockRejectedValueOnce(notFound());
  expect(await fetchListingSafety('s', 'l')).toBeNull();
  expect(transport.get).toHaveBeenCalledWith('/admin/stores/s/compliance/listings/l/safety');
  const denied = new Error('refused');
  transport.get.mockRejectedValueOnce(denied);
  await expect(fetchListingSafety('s', 'l')).rejects.toBe(denied);
});

it('saves product safety with a PUT to the listing', async () => {
  const dto = { listingId: 'l', productIdentifiers: ['A'] };
  transport.put.mockResolvedValueOnce({ data: { success: true, data: dto } });
  expect(await saveListingSafety('s', 'l', dto as never)).toEqual(dto);
  expect(transport.put).toHaveBeenCalledWith('/admin/stores/s/compliance/listings/l/safety', dto);
});
