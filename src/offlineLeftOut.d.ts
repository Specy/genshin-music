/** The client build's files the service worker keeps no offline copy of: vite.config.ts writes it. */
declare module 'virtual:offline-left-out' {
  const files: readonly string[];
  export default files;
}
