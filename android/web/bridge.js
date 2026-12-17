// The iOS editor sends its ready event as soon as its script executes.
window.webkit = {
    messageHandlers: {
        lotsWriter: { postMessage: (data) => (data.name === 'ready' ? Promise.resolve() : message(data)) },
    },
};
