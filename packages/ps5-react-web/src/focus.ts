import { nearest, type Direction } from './geometry.ts';

export type ScopeAction = 'l1' | 'r1' | 'l2' | 'r2' | 'triangle' | 'square' | 'options';
export type Action = Direction | 'confirm' | 'back' | ScopeAction;

/** Lo que se ha hecho con cada botón, para acompañarlo con sonidos o vibración. */
export type NavigationEvent =
  | { type: 'move' | 'blocked'; direction: Direction }
  | { type: 'press' | 'back'; handled: boolean }
  | { type: 'action'; action: ScopeAction; handled: boolean };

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
  row: boolean;
  /** Último elemento con foco: al volver a entrar, se recupera. */
  remembered: HTMLElement | null;
  onBack: (() => boolean) | undefined;
  onAction: ((action: ScopeAction) => boolean) | undefined;
}

const PRESS_MS = 90;
/** 32 de 1280, como en ps5-react. */
const SCROLL_MARGIN = 48;
export const SCROLL_ATTRIBUTE = 'data-ps5-scroll';
export const ANCHOR_ATTRIBUTE = 'data-ps5-anchor';
const SCROLLER = `[${SCROLL_ATTRIBUTE}]`;

const nodes = new Map<HTMLElement, FocusNode>();
const scopes = new Map<HTMLElement, FocusScopeNode>();
const traps: { element: HTMLElement; previous: HTMLElement | null }[] = [];
let current: HTMLElement | null = null;
let repairScheduled = false;
/** Dónde estaba el último elemento con foco que ha desaparecido. */
let lost: { scopes: HTMLElement[]; box: DOMRect } | null = null;

const activeTrap = () => traps.at(-1)?.element ?? null;
const reachable = (element: HTMLElement) => activeTrap()?.contains(element) ?? true;

function inDocumentOrder(): HTMLElement[] {
  return [...nodes.keys()]
    .filter(reachable)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

function* ancestors(element: HTMLElement | null, selector: string): Generator<HTMLElement> {
  for (
    let found = element?.closest<HTMLElement>(selector);
    found;
    found = found.parentElement?.closest<HTMLElement>(selector)
  ) {
    yield found;
  }
}

/** Lo justo para que el tramo se vea con su margen. */
function leastMove(viewStart: number, viewEnd: number, start: number, end: number): number {
  const before = viewStart - start + SCROLL_MARGIN;
  if (before > 0) return -before;
  return Math.max(0, end - viewEnd + SCROLL_MARGIN);
}

/** Desplaza cada ScrollView que contiene al elemento, contando con la escala de la preview. */
function reveal(element: HTMLElement): void {
  for (const scroller of ancestors(element, SCROLLER)) {
    const view = scroller.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const scale = view.height / scroller.offsetHeight || 1;
    if (scroller.getAttribute(SCROLL_ATTRIBUTE) === 'x') {
      scroller.scrollLeft += leastMove(
        view.left / scale,
        view.right / scale,
        box.left / scale,
        box.right / scale,
      );
      continue;
    }
    const anchor = element.closest<HTMLElement>(`[${ANCHOR_ATTRIBUTE}]`);
    const aligned =
      anchor && scroller.contains(anchor)
        ? (anchor.getBoundingClientRect().top - view.top) / scale - SCROLL_MARGIN
        : null;
    const bottom = (box.bottom - view.top) / scale;
    // Un bloque más alto que la pantalla no puede alinearse sin esconder lo que tiene el foco.
    const fits = aligned !== null && bottom - aligned <= view.height / scale;
    scroller.scrollTop += fits
      ? aligned
      : leastMove(view.top / scale, view.bottom / scale, box.top / scale, box.bottom / scale);
  }
}

/** Desde fuera de un ScrollView solo se alcanza lo que está mostrando. */
function onScreen(element: HTMLElement, from: HTMLElement): boolean {
  for (const scroller of ancestors(element.parentElement, SCROLLER)) {
    if (scroller.contains(from)) return true;
    const view = scroller.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (box.right <= view.left || box.left >= view.right) return false;
    if (box.bottom <= view.top || box.top >= view.bottom) return false;
  }
  return true;
}

/** Ámbitos que contienen al elemento, de dentro hacia fuera. */
function* scopesOf(element: HTMLElement | null): Generator<[HTMLElement, FocusScopeNode]> {
  for (let parent = element; parent; parent = parent.parentElement) {
    const scope = scopes.get(parent);
    if (scope) yield [parent, scope];
  }
}

export function setFocus(element: HTMLElement | null): void {
  if (element === current) return;
  const previous = current ? nodes.get(current) : undefined;
  current = element;
  previous?.setFocused(false);
  previous?.onBlur?.();
  if (!element) return;
  for (const [, scope] of scopesOf(element)) scope.remembered = element;
  const node = nodes.get(element);
  node?.setFocused(true);
  reveal(element);
  node?.onFocus?.();
}

function closest(box: DOMRect, elements: HTMLElement[]): HTMLElement | null {
  const distance = (element: HTMLElement) => {
    const other = element.getBoundingClientRect();
    return Math.hypot(other.left - box.left, other.top - box.top);
  };
  return elements.reduce<HTMLElement | null>(
    (best, element) => (best && distance(best) <= distance(element) ? best : element),
    null,
  );
}

const placeOf = (element: HTMLElement) => ({
  scopes: [...scopesOf(element)].map(([scope]) => scope),
  box: element.getBoundingClientRect(),
});

/** Si el elemento con foco desaparece, la pantalla nunca se queda sin foco. */
function repairFocus(): void {
  if (repairScheduled) return;
  repairScheduled = true;
  setTimeout(() => {
    repairScheduled = false;
    const from = lost;
    lost = null;
    if (current && nodes.has(current) && reachable(current)) return;
    const candidates = inDocumentOrder();
    for (const scope of from?.scopes ?? []) {
      const inside = candidates.filter((element) => scope.contains(element));
      if (from && inside.length > 0) return setFocus(closest(from.box, inside));
    }
    setFocus(candidates[0] ?? null);
  });
}

export function registerNode(element: HTMLElement, node: FocusNode): () => void {
  nodes.set(element, node);
  repairFocus();
  return () => {
    nodes.delete(element);
    if (current === element) {
      lost = placeOf(element);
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
    if (trap.previous && nodes.has(trap.previous)) return setFocus(trap.previous);
    lost = placeOf(element);
    repairFocus();
  };
}

export function requestAutoFocus(element: HTMLElement): void {
  if (!reachable(element)) return;
  // Como en la consola, no se lo quita a otro elemento de su mismo ámbito.
  const [scope] = scopesOf(element).next().value ?? [];
  if (current && nodes.has(current) && (!scope || scope.contains(current))) return;
  setFocus(element);
}

/**
 * Recorre los ámbitos de dentro hacia fuera hasta que uno consuma la acción. Sin foco
 * no llega a nadie, igual que en ps5-react: toda pantalla necesita algo enfocable.
 */
function bubble(handle: (scope: FocusScopeNode) => boolean | undefined): boolean {
  for (const [element, scope] of scopesOf(current)) {
    if (handle(scope) === true) return true;
    if (element === activeTrap()) return false;
  }
  return false;
}

/** Al entrar en otro ámbito se recupera el elemento que tenía el foco allí o, en una fila, el primero. */
function entryPoint(winner: HTMLElement, from: HTMLElement): HTMLElement {
  const entered = [...scopesOf(winner)].filter(([element]) => !element.contains(from)).at(-1);
  if (!entered) return winner;
  const [element, { remembered, row }] = entered;
  if (remembered && nodes.has(remembered)) return remembered;
  if (!row) return winner;
  return inDocumentOrder().find((node) => element.contains(node)) ?? winner;
}

/** Falso si no había adónde ir. */
function move(direction: Direction): boolean {
  const from = current;
  const goTo = (element: HTMLElement | null): boolean => {
    setFocus(element);
    return element !== null;
  };
  if (!from) return goTo(inDocumentOrder()[0] ?? null);
  const explicit = nodes.get(from)?.next[direction];
  const candidates = [...nodes.keys()].filter((element) => element !== from && reachable(element));
  if (explicit !== undefined) {
    const target = candidates.find((element) => nodes.get(element)?.focusKey === explicit);
    if (target) return goTo(target);
  }
  const box = from.getBoundingClientRect();
  const visible = candidates.filter((element) => onScreen(element, from));
  const search = (within: HTMLElement[]) =>
    within[
      nearest(
        box,
        within.map((element) => element.getBoundingClientRect()),
        direction,
      )
    ];
  const sideways = direction === 'left' || direction === 'right';
  // Primero dentro del ámbito más cercano y, si allí no hay nada, en los que lo contienen.
  for (const [element, scope] of scopesOf(from)) {
    const target = search(visible.filter((candidate) => element.contains(candidate)));
    if (target) return goTo(entryPoint(target, from));
    if (scope.trap || (scope.row && sideways)) return false;
  }
  const target = search(visible);
  return target ? goTo(entryPoint(target, from)) : false;
}

const controllers = new Set<(action: Action) => void>();

/** Recibe todas las acciones, además de la navegación por foco. */
export function listenToActions(listener: (action: Action) => void): () => void {
  controllers.add(listener);
  return () => controllers.delete(listener);
}

const watchers = new Set<(event: NavigationEvent) => void>();

export function watchNavigation(listener: (event: NavigationEvent) => void): () => void {
  watchers.add(listener);
  return () => watchers.delete(listener);
}

const report = (event: NavigationEvent) => {
  for (const watcher of [...watchers]) watcher(event);
};

export function dispatchAction(action: Action): void {
  for (const listener of [...controllers]) listener(action);
  switch (action) {
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      return report({ type: move(action) ? 'move' : 'blocked', direction: action });
    case 'back':
      return report({ type: 'back', handled: bubble((scope) => scope.onBack?.()) });
    case 'confirm': {
      const node = current ? nodes.get(current) : undefined;
      if (!node) return;
      node.setPressed(true);
      setTimeout(() => node.setPressed(false), PRESS_MS);
      node.onPress?.();
      return report({ type: 'press', handled: node.onPress !== undefined });
    }
    default:
      report({ type: 'action', action, handled: bubble((scope) => scope.onAction?.(action)) });
  }
}
