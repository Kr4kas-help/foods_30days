import { createAuthClient } from '@neon/auth';

const baseUrl = globalThis.LEGKOST_CONFIG?.authBaseUrl || '';
export const authClient = baseUrl ? createAuthClient(baseUrl) : null;

export async function getAccessToken() {
  if (!authClient) return null;
  const { data, error } = await authClient.token();
  if (error) throw error;
  return data?.token || null;
}
