/**
 * A short stand-in for a long text (SHA-256, as hex), such as a song's whole content as one string,
 * to keep and compare in its place. Where the browser gives no digest (an insecure origin), the text
 * itself, which compares the same.
 */
export async function digestOf(text: string): Promise<string> {
    const subtle = globalThis.crypto?.subtle
    if (subtle === undefined) return text
    const bytes = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)))
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
