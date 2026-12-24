// The cafe on the whole screen. Only the cafe and its controls are visible then, so anything needed has to be inside it.
export const canFill = () => !!document.fullscreenEnabled;
export const filled = () => !!document.fullscreenElement;
export const fill = (el) => (filled() ? document.exitFullscreen() : el.requestFullscreen()).catch(() => { /* the browser said no; the page still works */ });
export const fillButton = () => (canFill() ? `<button data-k="full">${filled() ? "Exit full screen" : "Full screen"}</button>` : "");
