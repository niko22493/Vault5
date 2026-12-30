import { nearest, type Direction } from './geometry.ts';

export type ScopeAction = 'l1' | 'r1' | 'l2' | 'r2' | 'triangle' | 'square' | 'options';
export type Action = Direction | 'confirm' | 'back' | ScopeAction;

export interface FocusNode {
  focusKey: string | undefined;
  next: Partial<Record<Direction, string | undefined>>;
  onPress: (() => void) | undefined;
  onFocus: (() => void) | undefined;
  onBlur: (() => void) | undefined;
  setFocused(focused: boolean): void;
  setPressed(pressed: boolean): void;
}

export interface FocusScopeNode {
  trap: boolean;
  onBack: (() => boolean) | undefined;
  onAction: ((action: ScopeAction) => boolean) | undefined;
}

const PRESS_MS = 90;
const SCROLL_MARGIN = 24;
export const SCROLL_ATTRIBUTE = 'data-ps5-scroll';

const nodes = new Map<HTMLElement, FocusNode>();
const scopes = new Map<HTMLElement, FocusScopeNode>();
const traps: { element: HTMLElement; previous: HTMLElement | null }[] = [];
let current: HTMLElement | null = null;
let repairScheduled = false;

const activeTrap = () => traps.at(-1)?.element ?? null;
const reachable = (element: HTMLElement) => activeTrap()?.contains(element) ?? true;

function inDocumentOrder(): HTMLElement[] {
  return [...nodes.keys()]
    .filter(reachable)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Desplaza lo justo para que el elemento se vea, teniendo en cuenta la escala de la preview. */
function reveal(element: HTMLElement): void {
  const scroller = element.closest<HTMLElement>(`[${SCROLL_ATTRIBUTE}]`);
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  const scale = view.height / scroller.offsetHeight || 1;
  const above = (view.top - box.top) / scale + SCROLL_MARGIN;
  const below = (box.bottom - view.bottom) / scale + SCROLL_MARGIN;
  if (above > 0) scroller.scrollTop -= above;
  else if (below > 0) scroller.scrollTop += below;
}

export function setFocus(element: HTMLElement | null): void {
  if (element === current) return;
  const previous = current ? nodes.get(current) : undefined;
  current = element;
  previous?.setFocused(false);
  previous?.onBlur?.();
  if (!element) return;
  const node = nodes.get(element);
  node?.setFocused(true);
  reveal(element);
  node?.onFocus?.();
}

/** Si el elemento con foco desaparece, la pantalla nunca se queda sin foco. */
function repairFocus(): void {
  if (repairScheduled) return;
  repairScheduled = true;
  setTimeout(() => {
    repairScheduled = false;
    if (current && nodes.has(current) && reachable(current)) return;
    setFocus(inDocumentOrder()[0] ?? null);
  });
}

export function registerNode(element: HTMLElement, node: FocusNode): () => void {
  nodes.set(element, node);
  repairFocus();
  return () => {
    nodes.delete(element);
    if (current === element) {
      current = null;
      repairFocus();
    }
  };
}

export function registerScope(element: HTMLElement, scope: FocusScopeNode): () => void {
  scopes.set(element, scope);
  const trap = scope.trap ? { element, previous: current } : null;
  if (trap) {
    traps.push(trap);
    repairFocus();
  }
  return () => {
    scopes.delete(element);
    if (!trap) return;
    traps.splice(traps.indexOf(trap), 1);
    if (trap.previous && nodes.has(trap.previous)) setFocus(trap.previous);
    else repairFocus();
  };
}

export function requestAutoFocus(element: HTMLElement): void {
  if (reachable(element)) setFocus(element);
}

/**
 * Recorre los ámbitos de dentro hacia fuera hasta que uno consuma la acción. Sin foco
 * no llega a nadie, igual que en ps5-react: toda pantalla necesita algo enfocable.
 */
function bubble(handle: (scope: FocusScopeNode) => boolean | undefined): boolean {
  for (let element = current; element; element = element.parentElement) {
    const scope = scopes.get(element);
    if (scope && handle(scope) === true) return true;
    if (element === activeTrap()) return false;
  }
  return false;
}

function move(direction: Direction): void {
  if (!current) return setFocus(inDocumentOrder()[0] ?? null);
  const explicit = nodes.get(current)?.next[direction];
  const candidates = [...nodes.keys()].filter(
    (element) => element !== current && reachable(element),
  );
  if (explicit !== undefined) {
    const target = candidates.find((element) => nodes.get(element)?.focusKey === explicit);
    if (target) return setFocus(target);
  }
  const index = nearest(
    current.getBoundingClientRect(),
    candidates.map((element) => element.getBoundingClientRect()),
    direction,
  );
  const target = candidates[index];
  if (target) setFocus(target);
}

export function dispatchAction(action: Action): void {
  switch (action) {
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      return move(action);
    case 'back':
      bubble((scope) => scope.onBack?.());
      return;
    case 'confirm': {
      const node = current ? nodes.get(current) : undefined;
      if (!node) return;
      node.setPressed(true);
      setTimeout(() => node.setPressed(false), PRESS_MS);
      node.onPress?.();
      return;
    }
    default:
      bubble((scope) => scope.onAction?.(action));
  }
}
