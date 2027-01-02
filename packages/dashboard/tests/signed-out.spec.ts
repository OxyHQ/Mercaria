import { expect, test } from '@playwright/test';

// A signed-out visit must land on the sign-in screen. The regression this guards:
// the FX provider above the auth gate queried with no QueryClient, and the whole
// app collapsed into the error boundary before any screen could render.
test('a signed-out visit shows the sign-in screen, not the error boundary', async ({ page }) => {
  await page.route(/https?:\/\/(?:api\.oxy\.so|localhost:4160)\//, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  await expect(page.getByTestId('app-error-fallback')).toHaveCount(0);
});
