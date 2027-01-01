import { beforeEach, expect, it, vi } from 'vitest';
const transport = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../client', () => ({ default: transport }));
import { fetchDac7Status, fetchDac7Year, saveDac7Profile } from '../dac7';

beforeEach(() => vi.resetAllMocks());

it('reads the status and a year from the store-scoped DAC7 routes', async () => {
  transport.get.mockResolvedValueOnce({
    data: { success: true, data: { profile: null, years: [] } },
  });
  expect(await fetchDac7Status('store-a')).toEqual({ profile: null, years: [] });
  expect(transport.get).toHaveBeenCalledWith('/admin/stores/store-a/tax/dac7');
  transport.get.mockResolvedValueOnce({ data: { success: true, data: { year: 2024 } } });
  await fetchDac7Year('store-a', 2024);
  expect(transport.get).toHaveBeenLastCalledWith('/admin/stores/store-a/tax/dac7/years/2024');
});

it('saves the profile and returns only what the server sent back, never the request', async () => {
  const masked = { tinMasked: '••••5678' };
  transport.put.mockResolvedValueOnce({ data: { success: true, data: masked } });
  const input = { tin: 'B12345678' } as never;
  const saved = await saveDac7Profile('s', input);
  expect(transport.put).toHaveBeenCalledWith('/admin/stores/s/tax/dac7/profile', input);
  expect(saved).toEqual(masked);
  expect(JSON.stringify(saved)).not.toContain('B12345678');
});

it('refuses a failure body instead of reading it as a saved profile', async () => {
  transport.put.mockResolvedValueOnce({ data: { success: false, message: 'nope' } });
  await expect(saveDac7Profile('s', {} as never)).rejects.toThrow();
});
