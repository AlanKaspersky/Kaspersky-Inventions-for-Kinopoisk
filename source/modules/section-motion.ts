const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const running = new WeakMap<HTMLElement, Animation>();

export function stopSectionMotion(element: HTMLElement): void {
    running.get(element)?.cancel();
    running.delete(element);
    delete element.dataset.cinemetricsHeightChanging;
}

function moveHeight(element: HTMLElement, from: number, to: number, done?: () => void): void {
    if (!element.isConnected || reducedMotion.matches || Math.abs(from - to) < 1) {
        done?.();
        return;
    }
    element.dataset.cinemetricsHeightChanging = "";
    const animation = element.animate({ height: [`${from}px`, `${to}px`] }, { duration: 240, easing: "cubic-bezier(.2,.7,.25,1)" });
    running.set(element, animation);
    animation.onfinish = () => {
        if (running.get(element) !== animation) return;
        running.delete(element);
        delete element.dataset.cinemetricsHeightChanging;
        done?.();
    };
}

export function resizeSection(element: HTMLElement, change: () => void): void {
    const before = element.hidden || reducedMotion.matches ? 0 : element.getBoundingClientRect().height;
    stopSectionMotion(element);
    change();
    if (!reducedMotion.matches) moveHeight(element, before, element.getBoundingClientRect().height);
}

export function hideSection(element: HTMLElement, done?: () => void): void {
    const before = element.hidden || reducedMotion.matches ? 0 : element.getBoundingClientRect().height;
    stopSectionMotion(element);
    element.inert = true;
    moveHeight(element, before, 0, () => {
        element.hidden = true;
        element.inert = false;
        done?.();
    });
}

export function scrollToSection(element: HTMLElement): void {
    if (element.getBoundingClientRect().top >= 76) return;
    element.scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "instant" : "smooth" });
}
