export function createIpcInvoker(bridge) {
    return {
        call(channel, request) {
            return bridge.invoke(channel, request);
        },
        onEvent(listener) {
            return bridge.onEvent(listener);
        },
    };
}
/**
 * Returns a typed registrar for the main process. Registration is validated
 * against the contract at compile time; the returned plain objects are wired
 * to `ipcMain.handle` by the app shell (thin, untyped glue).
 */
export function defineIpcHandlers() {
    return {
        handle(channel, handler) {
            return { channel, handler: handler };
        },
    };
}
//# sourceMappingURL=ipc.js.map