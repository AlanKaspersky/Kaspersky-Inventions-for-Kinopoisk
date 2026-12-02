import type { DefaultTreeAdapterTypes } from "parse5";

export type HtmlElement = DefaultTreeAdapterTypes.Element;
export type HtmlParent = DefaultTreeAdapterTypes.ParentNode;

function* descendants(parent: HtmlParent): Generator<DefaultTreeAdapterTypes.ChildNode> {
    const stack = [...parent.childNodes].reverse();
    while (stack.length) {
        const node = stack.pop();
        if (!node) return;
        yield node;
        if (!("childNodes" in node)) continue;
        for (let index = node.childNodes.length - 1; index >= 0; index--) {
            const child = node.childNodes[index];
            if (child) stack.push(child);
        }
    }
}

export function* elements(parent: HtmlParent, match: (element: HtmlElement) => boolean): Generator<HtmlElement> {
    for (const node of descendants(parent)) {
        if ("tagName" in node && match(node)) yield node;
    }
}

export function firstElement(parent: HtmlParent, match: (element: HtmlElement) => boolean): HtmlElement | undefined {
    for (const element of elements(parent, match)) return element;
    return undefined;
}

export function attribute(element: HtmlElement, name: string): string | undefined {
    return element.attrs.find((item) => item.name === name && !item.namespace)?.value;
}

export function hasClass(element: HtmlElement, name: string): boolean {
    return attribute(element, "class")?.split(/[\t\n\f\r ]+/).includes(name) ?? false;
}

export function textContent(parent: HtmlParent): string {
    const chunks: string[] = [];
    for (const node of descendants(parent)) {
        if ("value" in node) chunks.push(node.value);
    }
    return chunks.join("");
}
