/**
 * Sustituto web de `@ps5-react/core` para la preview, las pruebas y los tipos.
 *
 * En la consola este paquete no se usa: `ps5-react` resuelve el mismo nombre a su
 * propio runtime. Solo contiene lo que la tienda necesita y está documentado allí;
 * si añades algo aquí, comprueba antes que existe en el framework.
 */
import type { ComponentType } from 'react';

export { Animated, Easing, useAnimatedValue } from './animated.tsx';
export * from './components.tsx';
export * from './native.ts';
export type { NavigationEvent, ScopeAction } from './focus.ts';
export type { Style, StyleProp } from './style.ts';

export const AppRegistry = {
  registerComponent(_name: string, _provider: () => ComponentType): void {
    // La preview monta la aplicación directamente.
  },
};
