/* WebSocket URLs. The server checks credentials once, when the socket opens. */

import { request } from "./api";

function wsBase() {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/orders`;
}

/** Staff socket URL with a fresh access token (refreshed first if it has expired). */
export async function staffSocketUrl(): Promise<string> {
  try {
    await request("/auth/me"); // a 401 here triggers the token refresh in request()
  } catch {
    /* offline or logged out – the socket is rejected and the caller retries */
  }
  return `${wsBase()}?token=${encodeURIComponent(localStorage.getItem("token") ?? "")}`;
}

/** Table tablet socket URL, authenticated with the table's device key (in a hotel also the guest's
 * stay token). */
export function tableSocketUrl(slug: string, tableNumber: number, key: string, stay = ""): string {
  const url = `${wsBase()}?slug=${encodeURIComponent(slug)}&table=${tableNumber}&key=${encodeURIComponent(key)}`;
  return stay ? `${url}&stay=${encodeURIComponent(stay)}` : url;
}
