/**
 * `GET /robots.txt` on the API host, through the real app: anonymous, plain text,
 * and reached before anything that could refuse or rewrite it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../app.js';
import { renderApiRobotsTxt } from '../../services/seo/robots.js';

let server: Server;
let url: string;

beforeAll(async () => {
  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/robots.txt`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the API host’s robots.txt', () => {
  it.each(['GET', 'HEAD'])('answers %s with 200 plain text and no credential', async (method) => {
    const response = await fetch(url, { method });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe(method === 'HEAD' ? '' : renderApiRobotsTxt());
  });

  it('is not refused to a caller from an unknown origin, nor rate limited', async () => {
    const response = await fetch(url, { headers: { origin: 'https://crawler.example' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('ratelimit-limit')).toBeNull();
  });
});
