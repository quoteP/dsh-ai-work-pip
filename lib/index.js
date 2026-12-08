/**
 * Host half of the ai-work-pip bundle.
 *
 * The plugin is a Client-side overlay: it reads the live screencast that
 * `@linxin666/dsh-client-ui-browser-view` already publishes over its loopback
 * WebSocket, so nothing is needed on the Host side — no CDP session, no second
 * browser, no routes. The entry exists so the bundle has a plugin row the
 * Loader can mount, and so the Client half has a package to load from.
 */
export function apply() {}
